import { prisma } from "../config/prisma.js";
import {
  createNotification,
  getActiveMentorshipForStudent,
  getActiveMentorshipsForMentor,
  safeUserSelect,
} from "../utils/mentorship.js";
import { PUBLIC_ID_REGEX, normalizePublicId } from "../utils/publicId.js";

const connectionInclude = {
  mentor: { select: safeUserSelect },
  student: { select: safeUserSelect },
  requestedBy: { select: safeUserSelect },
};

function serializeConnection(reqRow, currentUserId) {
  return {
    ...reqRow,
    direction:
      reqRow.requestedById === currentUserId ? "OUTGOING" : "INCOMING",
  };
}

// POST /api/connections/request (MENTOR -> STUDENT or STUDENT -> MENTOR via publicId)
export const sendConnectionRequest = async (req, res) => {
  try {
    const rawPublicId = req.body?.publicId || req.body?.targetPublicId;
    const rawTargetUserId =
      req.body?.targetUserId || req.body?.mentorId || req.body?.studentId;
    const note =
      typeof req.body?.note === "string" && req.body.note.trim()
        ? req.body.note.trim().slice(0, 500)
        : null;

    if (!rawPublicId && !rawTargetUserId) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid Mentor ID or Student ID.",
      });
    }

    let normalizedPublicId = "";
    if (rawPublicId) {
      normalizedPublicId = normalizePublicId(String(rawPublicId));
      if (!PUBLIC_ID_REGEX.test(normalizedPublicId)) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid ID format. Expected MEN-XXXXXXXX for mentors or STU-XXXXXXXX for students.",
        });
      }
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const caller = await tx.user.findUnique({
          where: { id: req.user.userId },
          select: safeUserSelect,
        });

        if (!caller) {
          const err = new Error("Authenticated user not found.");
          err.statusCode = 401;
          throw err;
        }

        const expectedTargetRole =
          caller.role === "MENTOR" ? "STUDENT" : "MENTOR";

        if (normalizedPublicId) {
          if (caller.role === "MENTOR" && !normalizedPublicId.startsWith("STU-")) {
            const err = new Error(
              "As a mentor, you can only send requests to Student IDs (STU-XXXXXXXX)."
            );
            err.statusCode = 400;
            throw err;
          }
          if (
            caller.role === "STUDENT" &&
            !normalizedPublicId.startsWith("MEN-")
          ) {
            const err = new Error(
              "As a student, you can only send requests to Mentor IDs (MEN-XXXXXXXX)."
            );
            err.statusCode = 400;
            throw err;
          }
        }

        const target = await tx.user.findUnique({
          where: normalizedPublicId
            ? { publicId: normalizedPublicId }
            : { id: String(rawTargetUserId).trim() },
          select: safeUserSelect,
        });

        if (!target) {
          const err = new Error(
            normalizedPublicId
              ? `No ${expectedTargetRole.toLowerCase()} found with ID ${normalizedPublicId}.`
              : `Selected ${expectedTargetRole.toLowerCase()} was not found.`
          );
          err.statusCode = 404;
          throw err;
        }

        if (target.id === caller.id) {
          const err = new Error("You cannot connect with yourself.");
          err.statusCode = 400;
          throw err;
        }

        if (target.role !== expectedTargetRole) {
          const err = new Error(
            caller.role === "MENTOR"
              ? "Mentors can only connect with student accounts."
              : "Students can only connect with mentor accounts."
          );
          err.statusCode = 400;
          throw err;
        }

        const mentorId = caller.role === "MENTOR" ? caller.id : target.id;
        const studentId = caller.role === "STUDENT" ? caller.id : target.id;

        const existingSamePairActive = await tx.mentorship.findFirst({
          where: { mentorId, studentId, status: "ACTIVE" },
        });

        if (existingSamePairActive) {
          const err = new Error(
            "An active 1-on-1 mentorship relationship already exists between you."
          );
          err.statusCode = 409;
          throw err;
        }

        const studentActive = await tx.mentorship.findFirst({
          where: { studentId, status: "ACTIVE" },
        });

        if (studentActive) {
          const err = new Error(
            caller.role === "STUDENT"
              ? "You already have an active assigned mentor. Each student can have only one active mentor at a time."
              : "This student already has an active assigned mentor and cannot accept another connection."
          );
          err.statusCode = 409;
          throw err;
        }

        // Check for existing PENDING request for this pair in EITHER direction
        const existingPending = await tx.connectionRequest.findFirst({
          where: { mentorId, studentId, status: "PENDING" },
          include: connectionInclude,
        });

        if (existingPending) {
          if (existingPending.requestedById === caller.id) {
            const err = new Error(
              "A pending connection request with this user already exists."
            );
            err.statusCode = 409;
            err.existingRequest = serializeConnection(existingPending, caller.id);
            throw err;
          }

          // Opposite direction already pending: do NOT duplicate or auto-connect; surface existing pending request
          return {
            created: false,
            alreadyPendingFromOtherParty: true,
            connectionRequest: serializeConnection(existingPending, caller.id),
          };
        }

        const createdRequest = await tx.connectionRequest.create({
          data: {
            mentorId,
            studentId,
            requestedById: caller.id,
            status: "PENDING",
            note,
          },
          include: connectionInclude,
        });

        const callerName = caller.profile?.fullName || caller.publicId;
        const targetHref =
          target.role === "MENTOR"
            ? "/mentor/dashboard#connections"
            : "/dashboard#connections";

        await createNotification(
          {
            recipientId: target.id,
            actorId: caller.id,
            type: "connection_request",
            title: "New connection request",
            message: `${callerName} (${caller.publicId}) sent you a 1-on-1 connection request.`,
            href: targetHref,
          },
          tx
        );

        return {
          created: true,
          alreadyPendingFromOtherParty: false,
          connectionRequest: serializeConnection(createdRequest, caller.id),
        };
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    if (result.alreadyPendingFromOtherParty) {
      return res.status(200).json({
        success: true,
        alreadyPendingFromOtherParty: true,
        message:
          "This user already sent you a connection request. Review and accept or reject the existing request.",
        connectionRequest: result.connectionRequest,
      });
    }

    return res.status(201).json({
      success: true,
      alreadyPendingFromOtherParty: false,
      message: "Connection request sent. Waiting for recipient acceptance.",
      connectionRequest: result.connectionRequest,
    });
  } catch (error) {
    console.error("sendConnectionRequest error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
        ...(error.existingRequest
          ? { connectionRequest: error.existingRequest }
          : {}),
      });
    }
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A pending connection request or active relationship already exists.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to send connection request.",
    });
  }
};

// GET /api/connections/received
export const getReceivedConnections = async (req, res) => {
  try {
    const userId = req.user.userId;
    const roleFilter =
      req.user.role === "MENTOR" ? { mentorId: userId } : { studentId: userId };
    const statusParam =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    const requests = await prisma.connectionRequest.findMany({
      where: {
        ...roleFilter,
        requestedById: { not: userId },
        ...(statusParam && statusParam !== "ALL"
          ? { status: statusParam }
          : {}),
      },
      include: connectionInclude,
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      requests: requests.map((r) => serializeConnection(r, userId)),
    });
  } catch (error) {
    console.error("getReceivedConnections error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load received connection requests.",
    });
  }
};

// GET /api/connections/sent
export const getSentConnections = async (req, res) => {
  try {
    const userId = req.user.userId;
    const statusParam =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    const requests = await prisma.connectionRequest.findMany({
      where: {
        requestedById: userId,
        ...(statusParam && statusParam !== "ALL"
          ? { status: statusParam }
          : {}),
      },
      include: connectionInclude,
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      requests: requests.map((r) => serializeConnection(r, userId)),
    });
  } catch (error) {
    console.error("getSentConnections error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load sent connection requests.",
    });
  }
};

// GET /api/connections/my
export const getMyConnections = async (req, res) => {
  try {
    const userId = req.user.userId;
    const isMentor = req.user.role === "MENTOR";

    const [allRequests, activeMentorship, activeStudents] = await Promise.all([
      prisma.connectionRequest.findMany({
        where: isMentor ? { mentorId: userId } : { studentId: userId },
        include: connectionInclude,
        orderBy: { updatedAt: "desc" },
      }),
      !isMentor ? getActiveMentorshipForStudent(userId) : Promise.resolve(null),
      isMentor ? getActiveMentorshipsForMentor(userId) : Promise.resolve([]),
    ]);

    const serialized = allRequests.map((r) => serializeConnection(r, userId));

    return res.status(200).json({
      success: true,
      incomingRequests: serialized.filter((r) => r.requestedById !== userId),
      outgoingRequests: serialized.filter((r) => r.requestedById === userId),
      activeRelationship: activeMentorship || null,
      activeStudents,
    });
  } catch (error) {
    console.error("getMyConnections error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load your connections.",
    });
  }
};

// PATCH /api/connections/:id/accept (ONLY the intended recipient may accept)
export const acceptConnectionRequest = async (req, res) => {
  try {
    const userId = req.user.userId;

    const result = await prisma.$transaction(
      async (tx) => {
        const request = await tx.connectionRequest.findUnique({
          where: { id: req.params.id },
          include: connectionInclude,
        });

        if (!request) {
          const err = new Error("Connection request not found.");
          err.statusCode = 404;
          throw err;
        }

        const isParticipant =
          request.mentorId === userId || request.studentId === userId;
        if (!isParticipant) {
          const err = new Error(
            "You are not authorized to access this connection request."
          );
          err.statusCode = 403;
          throw err;
        }

        if (request.requestedById === userId) {
          const err = new Error(
            "You cannot accept a connection request you initiated. Waiting for the recipient."
          );
          err.statusCode = 403;
          throw err;
        }

        if (request.status !== "PENDING") {
          const err = new Error(
            `Cannot accept a connection request with status ${request.status}.`
          );
          err.statusCode = 400;
          throw err;
        }

        const studentActive = await tx.mentorship.findFirst({
          where: {
            studentId: request.studentId,
            status: "ACTIVE",
          },
        });

        if (studentActive) {
          const err = new Error(
            "Student already has an active assigned mentor."
          );
          err.statusCode = 409;
          throw err;
        }

        const now = new Date();

        const acceptedRequest = await tx.connectionRequest.update({
          where: { id: request.id },
          data: {
            status: "ACCEPTED",
            respondedAt: now,
          },
          include: connectionInclude,
        });

        // Safely cancel any other PENDING requests involving this student so no duplicate relationship can form
        await tx.connectionRequest.updateMany({
          where: {
            studentId: request.studentId,
            id: { not: request.id },
            status: "PENDING",
          },
          data: {
            status: "CANCELLED",
            respondedAt: now,
          },
        });

        // Create or promote Mentorship record cleanly for sessions, chat & history
        const existingOpenMentorship = await tx.mentorship.findFirst({
          where: {
            mentorId: request.mentorId,
            studentId: request.studentId,
            status: { in: ["PENDING", "ACTIVE"] },
          },
        });

        let mentorship;
        if (existingOpenMentorship) {
          mentorship = await tx.mentorship.update({
            where: { id: existingOpenMentorship.id },
            data: { status: "ACTIVE", respondedAt: now },
            include: {
              mentor: { select: safeUserSelect },
              student: { select: safeUserSelect },
            },
          });
        } else {
          mentorship = await tx.mentorship.create({
            data: {
              mentorId: request.mentorId,
              studentId: request.studentId,
              status: "ACTIVE",
              note: request.note,
              respondedAt: now,
            },
            include: {
              mentor: { select: safeUserSelect },
              student: { select: safeUserSelect },
            },
          });
        }

        // Clean any legacy pending Mentorship rows for this student
        await tx.mentorship.updateMany({
          where: {
            studentId: request.studentId,
            id: { not: mentorship.id },
            status: "PENDING",
          },
          data: { status: "REJECTED", respondedAt: now },
        });

        const acceptor =
          userId === request.mentorId ? request.mentor : request.student;
        const requester = request.requestedBy;
        const acceptorName = acceptor.profile?.fullName || acceptor.publicId;
        const requesterName = requester.profile?.fullName || requester.publicId;

        const requesterHref =
          requester.role === "MENTOR"
            ? `/mentor/students/${request.studentId}`
            : `/dashboard#connections`;
        const acceptorHref =
          acceptor.role === "MENTOR"
            ? `/mentor/students/${request.studentId}`
            : `/dashboard#connections`;

        await createNotification(
          {
            recipientId: requester.id,
            actorId: acceptor.id,
            type: "connection_accepted",
            title: "Connection request accepted",
            message: `${acceptorName} (${acceptor.publicId}) accepted your connection request. You are now paired 1-on-1!`,
            href: requesterHref,
          },
          tx
        );

        await createNotification(
          {
            recipientId: acceptor.id,
            actorId: requester.id,
            type: "connection_accepted",
            title: "1-on-1 connection active",
            message: `You are now connected 1-on-1 with ${requesterName} (${requester.publicId}).`,
            href: acceptorHref,
          },
          tx
        );

        return {
          connectionRequest: serializeConnection(acceptedRequest, userId),
          mentorship,
        };
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    return res.status(200).json({
      success: true,
      message: "Connection accepted! One-to-one mentorship is now active.",
      ...result,
    });
  } catch (error) {
    console.error("acceptConnectionRequest error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "This student already has an active assigned mentor.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to accept connection request.",
    });
  }
};

// PATCH /api/connections/:id/reject (ONLY the intended recipient may reject)
export const rejectConnectionRequest = async (req, res) => {
  try {
    const userId = req.user.userId;

    const updated = await prisma.$transaction(
      async (tx) => {
        const request = await tx.connectionRequest.findUnique({
          where: { id: req.params.id },
          include: connectionInclude,
        });

        if (!request) {
          const err = new Error("Connection request not found.");
          err.statusCode = 404;
          throw err;
        }

        const isParticipant =
          request.mentorId === userId || request.studentId === userId;
        if (!isParticipant) {
          const err = new Error(
            "You are not authorized to access this connection request."
          );
          err.statusCode = 403;
          throw err;
        }

        if (request.requestedById === userId) {
          const err = new Error(
            "You cannot reject a request you sent. Use cancel instead."
          );
          err.statusCode = 403;
          throw err;
        }

        if (request.status !== "PENDING") {
          const err = new Error(
            `Cannot reject a connection request with status ${request.status}.`
          );
          err.statusCode = 400;
          throw err;
        }

        const rejected = await tx.connectionRequest.update({
          where: { id: request.id },
          data: {
            status: "REJECTED",
            respondedAt: new Date(),
          },
          include: connectionInclude,
        });

        const recipient =
          userId === request.mentorId ? request.mentor : request.student;
        const recipientName = recipient.profile?.fullName || recipient.publicId;
        const requesterHref =
          request.requestedBy.role === "MENTOR"
            ? "/mentor/dashboard#connections"
            : "/dashboard#connections";

        await createNotification(
          {
            recipientId: request.requestedById,
            actorId: recipient.id,
            type: "connection_rejected",
            title: "Connection request declined",
            message: `${recipientName} (${recipient.publicId}) declined your connection request.`,
            href: requesterHref,
          },
          tx
        );

        return serializeConnection(rejected, userId);
      },
      { maxWait: 10000, timeout: 15000 }
    );

    return res.status(200).json({
      success: true,
      message: "Connection request declined.",
      connectionRequest: updated,
    });
  } catch (error) {
    console.error("rejectConnectionRequest error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to decline connection request.",
    });
  }
};

// PATCH /api/connections/:id/cancel (ONLY the original requester while PENDING)
export const cancelConnectionRequest = async (req, res) => {
  try {
    const userId = req.user.userId;

    const updated = await prisma.$transaction(
      async (tx) => {
        const request = await tx.connectionRequest.findUnique({
          where: { id: req.params.id },
          include: connectionInclude,
        });

        if (!request) {
          const err = new Error("Connection request not found.");
          err.statusCode = 404;
          throw err;
        }

        if (request.requestedById !== userId) {
          const err = new Error(
            "Only the sender can cancel an outgoing connection request."
          );
          err.statusCode = 403;
          throw err;
        }

        if (request.status !== "PENDING") {
          const err = new Error(
            "Only pending connection requests can be cancelled."
          );
          err.statusCode = 400;
          throw err;
        }

        const cancelled = await tx.connectionRequest.update({
          where: { id: request.id },
          data: {
            status: "CANCELLED",
            respondedAt: new Date(),
          },
          include: connectionInclude,
        });

        return serializeConnection(cancelled, userId);
      },
      { maxWait: 10000, timeout: 15000 }
    );

    return res.status(200).json({
      success: true,
      message: "Pending connection request cancelled.",
      connectionRequest: updated,
    });
  } catch (error) {
    console.error("cancelConnectionRequest error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to cancel connection request.",
    });
  }
};
