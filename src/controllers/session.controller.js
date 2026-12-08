import crypto from "node:crypto";
import { prisma } from "../config/prisma.js";
import {
  createNotification,
  requireActiveMentorshipBetween,
  safeUserSelect,
} from "../utils/mentorship.js";

function generateJoinCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(4);
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `MH-${suffix}`;
}

const sessionInclude = {
  mentor: { select: safeUserSelect },
  student: { select: safeUserSelect },
  _count: {
    select: {
      messages: true,
      codeSnapshots: true,
    },
  },
};

// POST /api/sessions (MENTOR ONLY - must specify an assigned 1:1 student)
export const createSession = async (req, res) => {
  try {
    const mentor = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: safeUserSelect,
    });

    if (!mentor || mentor.role !== "MENTOR") {
      return res.status(403).json({
        success: false,
        message: "Only mentors can create mentorship sessions.",
      });
    }

    const { title, topic, scheduledAt, scheduledFor, studentId } = req.body;
    const rawTitle = typeof title === "string" ? title.trim() : "";

    if (rawTitle.length < 3) {
      return res.status(400).json({
        success: false,
        message: "Session title must contain at least 3 characters.",
      });
    }

    if (typeof studentId !== "string" || !studentId.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please select an assigned student for this one-to-one session.",
      });
    }

    const mentorship = await requireActiveMentorshipBetween(
      mentor.id,
      studentId.trim()
    );

    const scheduleValue = scheduledFor || scheduledAt;
    let parsedSchedule = null;
    if (scheduleValue) {
      const dt = new Date(scheduleValue);
      if (Number.isNaN(dt.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid scheduled date/time.",
        });
      }
      parsedSchedule = dt;
    }

    let joinCode = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = generateJoinCode();
      const existing = await prisma.session.findUnique({
        where: { joinCode: candidate },
        select: { id: true },
      });
      if (!existing) {
        joinCode = candidate;
        break;
      }
    }

    if (!joinCode) {
      return res.status(500).json({
        success: false,
        message: "Unable to generate a unique join code. Please try again.",
      });
    }

    const session = await prisma.$transaction(async (tx) => {
      const created = await tx.session.create({
        data: {
          title: rawTitle,
          topic:
            typeof topic === "string" && topic.trim() ? topic.trim() : null,
          joinCode,
          status: "PENDING",
          scheduledFor: parsedSchedule,
          mentorId: mentor.id,
          studentId: mentorship.studentId,
          mentorshipId: mentorship.id,
        },
        include: sessionInclude,
      });

      const studentName =
        mentorship.student.profile?.fullName || mentorship.student.email;

      await createNotification(
        {
          recipientId: mentor.id,
          actorId: mentor.id,
          type: "session_created",
          title: "Session created",
          message: `Created "${created.title}" for ${studentName} (Code: ${created.joinCode}).`,
          href: `/sessions/${created.id}/room`,
        },
        tx
      );

      await createNotification(
        {
          recipientId: mentorship.studentId,
          actorId: mentor.id,
          type: "session_created",
          title: "New mentorship session scheduled",
          message: `${
            mentor.profile?.fullName || mentor.email
          } created "${created.title}". Join with code ${created.joinCode}.`,
          href: "/sessions/join",
        },
        tx
      );

      return created;
    }, { maxWait: 10000, timeout: 15000 });

    return res.status(201).json({
      success: true,
      message: "Session created successfully.",
      session,
    });
  } catch (error) {
    console.error("createSession error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to create session.",
    });
  }
};

// GET /api/sessions/my (strictly scoped to caller's own 1:1 sessions)
export const getMySessions = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { studentId } = req.query;

    let whereClause;
    if (req.user.role === "MENTOR") {
      whereClause = {
        mentorId: userId,
        ...(typeof studentId === "string" && studentId.trim()
          ? { studentId: studentId.trim() }
          : {}),
      };
    } else {
      whereClause = {
        studentId: userId,
      };
    }

    const sessions = await prisma.session.findMany({
      where: whereClause,
      include: sessionInclude,
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      sessions,
    });
  } catch (error) {
    console.error("getMySessions error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve sessions.",
    });
  }
};

// GET /api/sessions/:id (strictly owner mentor or assigned student)
export const getSessionById = async (req, res) => {
  try {
    const session = await prisma.session.findUnique({
      where: { id: req.params.id },
      include: {
        ...sessionInclude,
        messages: {
          include: { sender: { select: safeUserSelect } },
          orderBy: { createdAt: "asc" },
        },
        codeSnapshots: {
          include: { author: { select: safeUserSelect } },
          orderBy: { createdAt: "desc" },
        },
      },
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
        message: "You are not authorized to access this session.",
      });
    }

    return res.status(200).json({
      success: true,
      session,
    });
  } catch (error) {
    console.error("getSessionById error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve session details.",
    });
  }
};

// POST /api/sessions/join (STUDENT ONLY - only the assigned student of that session)
export const joinSession = async (req, res) => {
  try {
    const rawCode = req.body?.joinCode;
    if (typeof rawCode !== "string" || !rawCode.trim()) {
      return res.status(400).json({
        success: false,
        message: "A valid session join code is required.",
      });
    }

    const normalizedCode = rawCode.trim().toUpperCase();

    const updatedSession = await prisma.$transaction(
      async (tx) => {
        const session = await tx.session.findUnique({
          where: { joinCode: normalizedCode },
          include: sessionInclude,
        });

        if (!session) {
          const err = new Error(
            "Invalid session code. No matching session found."
          );
          err.statusCode = 404;
          throw err;
        }

        if (session.studentId !== req.user.userId) {
          const err = new Error(
            "You are not authorized to join this private one-to-one session."
          );
          err.statusCode = 403;
          throw err;
        }

        await requireActiveMentorshipBetween(session.mentorId, req.user.userId, tx);

        if (session.status === "COMPLETED") {
          const err = new Error("This session has already ended.");
          err.statusCode = 400;
          throw err;
        }

        if (session.status === "ACTIVE") {
          const err = new Error("You have already joined this active session.");
          err.statusCode = 409;
          throw err;
        }

        const now = new Date();
        const updateResult = await tx.session.updateMany({
          where: {
            id: session.id,
            status: "PENDING",
            studentId: req.user.userId,
          },
          data: {
            status: "ACTIVE",
            startedAt: now,
          },
        });

        if (updateResult.count === 0) {
          const err = new Error(
            "Session state changed before joining. Please refresh and try again."
          );
          err.statusCode = 409;
          throw err;
        }

        const refreshed = await tx.session.findUnique({
          where: { id: session.id },
          include: sessionInclude,
        });

        const studentName =
          refreshed.student?.profile?.fullName ||
          refreshed.student?.email ||
          "Student";

        await createNotification(
          {
            recipientId: refreshed.mentorId,
            actorId: req.user.userId,
            type: "session_joined",
            title: "Student joined session",
            message: `${studentName} joined "${
              refreshed.title || refreshed.joinCode
            }". The session is now ACTIVE.`,
            href: `/sessions/${refreshed.id}/room`,
          },
          tx
        );

        await createNotification(
          {
            recipientId: req.user.userId,
            actorId: req.user.userId,
            type: "session_active",
            title: "Session is now active",
            message: `You joined "${
              refreshed.title || refreshed.joinCode
            }". Live room is open.`,
            href: `/sessions/${refreshed.id}/room`,
          },
          tx
        );

        return refreshed;
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    const io = req.app.get("io");
    if (io) {
      io.to(`session:${updatedSession.id}`).emit("session:updated", updatedSession);
    }

    return res.status(200).json({
      success: true,
      message: "Joined session successfully. Session is now active.",
      session: updatedSession,
    });
  } catch (error) {
    console.error("joinSession error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to join session.",
    });
  }
};

// PATCH /api/sessions/:id/end (MENTOR ONLY - session owner)
export const endSession = async (req, res) => {
  try {
    const sessionId = req.params.id;

    const updatedSession = await prisma.$transaction(
      async (tx) => {
        const session = await tx.session.findUnique({
          where: { id: sessionId },
          include: sessionInclude,
        });

        if (!session) {
          const err = new Error("Session not found.");
          err.statusCode = 404;
          throw err;
        }

        if (session.mentorId !== req.user.userId) {
          const err = new Error(
            "Only the session's mentor can end this session."
          );
          err.statusCode = 403;
          throw err;
        }

        if (session.status === "COMPLETED") {
          const err = new Error("This session has already been completed.");
          err.statusCode = 400;
          throw err;
        }

        const now = new Date();
        const result = await tx.session.update({
          where: { id: session.id },
          data: {
            status: "COMPLETED",
            endedAt: now,
          },
          include: sessionInclude,
        });

        await createNotification(
          {
            recipientId: result.mentorId,
            actorId: req.user.userId,
            type: "session_completed",
            title: "Session completed",
            message: `"${result.title || result.joinCode}" has been marked as COMPLETED.`,
            href: "/sessions/history",
          },
          tx
        );

        if (result.studentId) {
          await createNotification(
            {
              recipientId: result.studentId,
              actorId: req.user.userId,
              type: "session_completed",
              title: "Session completed",
              message: `Your mentor ended "${
                result.title || result.joinCode
              }". View it in Session History.`,
              href: "/sessions/history",
            },
            tx
          );
        }

        return result;
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    const io = req.app.get("io");
    if (io) {
      io.to(`session:${updatedSession.id}`).emit("session:ended", {
        sessionId: updatedSession.id,
        session: updatedSession,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Session ended successfully.",
      session: updatedSession,
    });
  } catch (error) {
    console.error("endSession error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to end session.",
    });
  }
};

// POST /api/sessions/:id/snapshots (strictly session participants)
export const createCodeSnapshot = async (req, res) => {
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
        message: "You are not authorized to save snapshots in this session.",
      });
    }

    const { code, language, label } = req.body;
    if (typeof code !== "string" || !code.trim()) {
      return res.status(400).json({
        success: false,
        message: "Snapshot code cannot be empty.",
      });
    }

    const snapshot = await prisma.codeSnapshot.create({
      data: {
        sessionId: session.id,
        authorId: userId,
        code,
        language:
          typeof language === "string" && language.trim()
            ? language.trim()
            : "javascript",
        label: typeof label === "string" && label.trim() ? label.trim() : null,
      },
      include: {
        author: { select: safeUserSelect },
      },
    });

    const io = req.app.get("io");
    if (io) {
      io.to(`session:${session.id}`).emit("snapshot:created", snapshot);
    }

    return res.status(201).json({
      success: true,
      snapshot,
    });
  } catch (error) {
    console.error("createCodeSnapshot error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to save code snapshot.",
    });
  }
};
