import { prisma } from "../config/prisma.js";
import {
  createNotification,
  requireActiveMentorshipByUserPair,
  safeUserSelect,
} from "../utils/mentorship.js";

// GET /api/messages/conversations
export const getConversations = async (req, res) => {
  try {
    const userId = req.user.userId;

    const mentorships = await prisma.mentorship.findMany({
      where: {
        status: "ACTIVE",
        OR: [{ mentorId: userId }, { studentId: userId }],
      },
      include: {
        mentor: { select: safeUserSelect },
        student: { select: safeUserSelect },
        messages: {
          where: { sessionId: null },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    const conversations = mentorships.map((m) => {
      const partner = m.mentorId === userId ? m.student : m.mentor;
      return {
        mentorshipId: m.id,
        partner,
        lastMessage: m.messages[0] || null,
      };
    });

    return res.status(200).json({
      success: true,
      conversations,
    });
  } catch (error) {
    console.error("getConversations error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load conversations.",
    });
  }
};

// GET /api/messages?partnerId=...
export const getDirectMessages = async (req, res) => {
  try {
    const userId = req.user.userId;
    const requestedPartnerId =
      typeof req.query.partnerId === "string" && req.query.partnerId.trim()
        ? req.query.partnerId.trim()
        : null;

    if (!requestedPartnerId) {
      const firstActive = await prisma.mentorship.findFirst({
        where: {
          status: "ACTIVE",
          OR: [{ mentorId: userId }, { studentId: userId }],
        },
        include: {
          mentor: { select: safeUserSelect },
          student: { select: safeUserSelect },
        },
        orderBy: { updatedAt: "desc" },
      });

      if (!firstActive) {
        return res.status(200).json({
          success: true,
          partner: null,
          messages: [],
        });
      }

      const partner =
        firstActive.mentorId === userId
          ? firstActive.student
          : firstActive.mentor;

      const messages = await prisma.message.findMany({
        where: {
          sessionId: null,
          OR: [
            { mentorshipId: firstActive.id },
            {
              senderId: firstActive.mentorId,
              receiverId: firstActive.studentId,
            },
            {
              senderId: firstActive.studentId,
              receiverId: firstActive.mentorId,
            },
          ],
        },
        include: { sender: { select: safeUserSelect } },
        orderBy: { createdAt: "asc" },
      });

      return res.status(200).json({
        success: true,
        partner,
        messages,
      });
    }

    const { mentorship, counterpart } =
      await requireActiveMentorshipByUserPair(userId, requestedPartnerId);

    const messages = await prisma.message.findMany({
      where: {
        sessionId: null,
        OR: [
          { mentorshipId: mentorship.id },
          {
            senderId: mentorship.mentorId,
            receiverId: mentorship.studentId,
          },
          {
            senderId: mentorship.studentId,
            receiverId: mentorship.mentorId,
          },
        ],
      },
      include: { sender: { select: safeUserSelect } },
      orderBy: { createdAt: "asc" },
    });

    return res.status(200).json({
      success: true,
      partner: counterpart,
      messages,
    });
  } catch (error) {
    console.error("getDirectMessages error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to load conversation messages.",
    });
  }
};

// POST /api/messages (Send direct message to an active mentorship partner)
export const sendDirectMessage = async (req, res) => {
  try {
    const content = req.body?.content;
    const receiverId = req.body?.receiverId;

    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: "Message content cannot be empty.",
      });
    }

    if (content.trim().length > 4000) {
      return res.status(400).json({
        success: false,
        message: "Message cannot exceed 4000 characters.",
      });
    }

    let targetPartnerId =
      typeof receiverId === "string" && receiverId.trim()
        ? receiverId.trim()
        : null;

    if (!targetPartnerId && req.user.role === "STUDENT") {
      const active = await prisma.mentorship.findFirst({
        where: { studentId: req.user.userId, status: "ACTIVE" },
        select: { mentorId: true },
      });
      targetPartnerId = active?.mentorId || null;
    }

    if (!targetPartnerId) {
      return res.status(400).json({
        success: false,
        message: "A valid receiverId for an active mentorship partner is required.",
      });
    }

    const { mentorship, counterpart } =
      await requireActiveMentorshipByUserPair(req.user.userId, targetPartnerId);

    const created = await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          content: content.trim(),
          senderId: req.user.userId,
          receiverId: counterpart.id,
          mentorshipId: mentorship.id,
          sessionId: null,
        },
        include: {
          sender: { select: safeUserSelect },
        },
      });

      const senderName =
        message.sender?.profile?.fullName ||
        message.sender?.email ||
        "Partner";

      await createNotification(
        {
          recipientId: counterpart.id,
          actorId: req.user.userId,
          type: "message",
          title: `New message from ${senderName}`,
          message:
            content.trim().length > 120
              ? `${content.trim().slice(0, 117)}...`
              : content.trim(),
          href: `/messages?partnerId=${encodeURIComponent(req.user.userId)}`,
        },
        tx
      );

      return message;
    }, { maxWait: 10000, timeout: 15000 });

    return res.status(201).json({
      success: true,
      message: created,
    });
  } catch (error) {
    console.error("sendDirectMessage error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to send message.",
    });
  }
};

// GET /api/sessions/:id/messages
export const getSessionMessages = async (req, res) => {
  try {
    const session = await prisma.session.findUnique({
      where: { id: req.params.id },
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    const userId = req.user.userId;
    if (session.mentorId !== userId && session.studentId !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this session chat.",
      });
    }

    const messages = await prisma.message.findMany({
      where: { sessionId: session.id },
      include: { sender: { select: safeUserSelect } },
      orderBy: { createdAt: "asc" },
    });

    return res.status(200).json({
      success: true,
      messages,
    });
  } catch (error) {
    console.error("getSessionMessages error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load session messages.",
    });
  }
};

// POST /api/sessions/:id/messages
export const sendSessionMessage = async (req, res) => {
  try {
    const content = req.body?.content;
    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: "Message content cannot be empty.",
      });
    }

    const session = await prisma.session.findUnique({
      where: { id: req.params.id },
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    const userId = req.user.userId;
    if (session.mentorId !== userId && session.studentId !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to post in this session room.",
      });
    }

    const receiverId =
      session.mentorId === userId ? session.studentId : session.mentorId;

    const created = await prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          content: content.trim(),
          sessionId: session.id,
          mentorshipId: session.mentorshipId,
          senderId: userId,
          receiverId: receiverId || null,
        },
        include: { sender: { select: safeUserSelect } },
      });

      if (receiverId) {
        const senderName =
          msg.sender?.profile?.fullName || msg.sender?.email || "Partner";

        await createNotification(
          {
            recipientId: receiverId,
            actorId: userId,
            type: "message",
            title: `Session room message from ${senderName}`,
            message:
              content.trim().length > 120
                ? `${content.trim().slice(0, 117)}...`
                : content.trim(),
            href: `/sessions/${session.id}/room`,
          },
          tx
        );
      }

      return msg;
    }, { maxWait: 10000, timeout: 15000 });

    const io = req.app.get("io");
    if (io) {
      io.to(`session:${session.id}`).emit("chat:message", created);
    }

    return res.status(201).json({
      success: true,
      message: created,
    });
  } catch (error) {
    console.error("sendSessionMessage error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to send session message.",
    });
  }
};
