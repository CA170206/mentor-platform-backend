import { prisma } from "../config/prisma.js";
import {
  createNotification,
  safeUserSelect,
} from "../utils/mentorship.js";

// POST /api/mentorships/request (STUDENT ONLY)
export const requestMentorship = async (req, res) => {
  try {
    const { mentorId, note } = req.body || {};

    if (typeof mentorId !== "string" || !mentorId.trim()) {
      return res.status(400).json({
        success: false,
        message: "A valid mentorId is required.",
      });
    }

    const created = await prisma.$transaction(
      async (tx) => {
        const mentor = await tx.user.findUnique({
          where: { id: mentorId.trim() },
          select: safeUserSelect,
        });

        if (!mentor || mentor.role !== "MENTOR") {
          const err = new Error("Selected mentor was not found.");
          err.statusCode = 404;
          throw err;
        }

        const student = await tx.user.findUnique({
          where: { id: req.user.userId },
          select: safeUserSelect,
        });

        if (!student || student.role !== "STUDENT") {
          const err = new Error("Only student accounts can request mentorship.");
          err.statusCode = 403;
          throw err;
        }

        const existingActive = await tx.mentorship.findFirst({
          where: {
            studentId: req.user.userId,
            status: "ACTIVE",
          },
        });

        if (existingActive) {
          const err = new Error(
            "You already have an active assigned mentor. Each student can have one active mentor at a time."
          );
          err.statusCode = 409;
          throw err;
        }

        const existingPendingWithSame = await tx.mentorship.findFirst({
          where: {
            mentorId: mentor.id,
            studentId: req.user.userId,
            status: "PENDING",
          },
        });

        const existingPendingConn = await tx.connectionRequest.findFirst({
          where: {
            mentorId: mentor.id,
            studentId: req.user.userId,
            status: "PENDING",
          },
        });

        if (existingPendingWithSame || existingPendingConn) {
          const err = new Error(
            "You already have a pending mentorship request with this mentor."
          );
          err.statusCode = 409;
          throw err;
        }

        const mentorship = await tx.mentorship.create({
          data: {
            mentorId: mentor.id,
            studentId: req.user.userId,
            status: "PENDING",
            note: typeof note === "string" && note.trim() ? note.trim() : null,
          },
          include: {
            mentor: { select: safeUserSelect },
            student: { select: safeUserSelect },
          },
        });

        await tx.connectionRequest.create({
          data: {
            id: `cr_${mentorship.id}`,
            mentorId: mentor.id,
            studentId: req.user.userId,
            requestedById: req.user.userId,
            status: "PENDING",
            note: typeof note === "string" && note.trim() ? note.trim() : null,
          },
        });

        const studentName = student.profile?.fullName || student.email;

        await createNotification(
          {
            recipientId: mentor.id,
            actorId: student.id,
            type: "mentorship_request",
            title: "New mentorship request",
            message: `${studentName} requested 1-on-1 mentorship with you.`,
            href: "/mentor/students",
          },
          tx
        );

        await createNotification(
          {
            recipientId: student.id,
            actorId: mentor.id,
            type: "mentorship_request",
            title: "Mentorship request sent",
            message: `Your request to ${
              mentor.profile?.fullName || mentor.email
            } is pending approval.`,
            href: "/mentors",
          },
          tx
        );

        return mentorship;
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    return res.status(201).json({
      success: true,
      message: "Mentorship request submitted.",
      mentorship: created,
    });
  } catch (error) {
    console.error("requestMentorship error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message:
          "A duplicate mentorship request or active assignment already exists.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to submit mentorship request.",
    });
  }
};

// GET /api/mentorships/my
export const getMyMentorships = async (req, res) => {
  try {
    if (req.user.role === "STUDENT") {
      const relationships = await prisma.mentorship.findMany({
        where: { studentId: req.user.userId },
        include: {
          mentor: { select: safeUserSelect },
          student: { select: safeUserSelect },
        },
        orderBy: { updatedAt: "desc" },
      });

      const activeMentorship =
        relationships.find((r) => r.status === "ACTIVE") || null;

      return res.status(200).json({
        success: true,
        activeMentorship,
        requests: relationships,
      });
    }

    const relationships = await prisma.mentorship.findMany({
      where: { mentorId: req.user.userId },
      include: {
        mentor: { select: safeUserSelect },
        student: { select: safeUserSelect },
        _count: {
          select: { sessions: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      activeStudents: relationships.filter((r) => r.status === "ACTIVE"),
      pendingRequests: relationships.filter((r) => r.status === "PENDING"),
      pastMentorships: relationships.filter(
        (r) => r.status === "REJECTED" || r.status === "ENDED"
      ),
    });
  } catch (error) {
    console.error("getMyMentorships error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load mentorship relationships.",
    });
  }
};

// PATCH /api/mentorships/:id/accept (MENTOR ONLY)
export const acceptMentorship = async (req, res) => {
  try {
    const updated = await prisma.$transaction(
      async (tx) => {
        const mentorship = await tx.mentorship.findUnique({
          where: { id: req.params.id },
          include: {
            mentor: { select: safeUserSelect },
            student: { select: safeUserSelect },
          },
        });

        if (!mentorship) {
          const err = new Error("Mentorship request not found.");
          err.statusCode = 404;
          throw err;
        }

        if (mentorship.mentorId !== req.user.userId) {
          const err = new Error(
            "You are not authorized to respond to this mentorship request."
          );
          err.statusCode = 403;
          throw err;
        }

        if (mentorship.status !== "PENDING") {
          const err = new Error(
            `Cannot accept a mentorship request in ${mentorship.status} state.`
          );
          err.statusCode = 400;
          throw err;
        }

        const existingStudentActive = await tx.mentorship.findFirst({
          where: {
            studentId: mentorship.studentId,
            status: "ACTIVE",
          },
        });

        if (existingStudentActive) {
          const err = new Error(
            "This student already has an active assigned mentor."
          );
          err.statusCode = 409;
          throw err;
        }

        const now = new Date();
        const accepted = await tx.mentorship.update({
          where: { id: mentorship.id },
          data: {
            status: "ACTIVE",
            respondedAt: now,
          },
          include: {
            mentor: { select: safeUserSelect },
            student: { select: safeUserSelect },
          },
        });

        // Sync ConnectionRequest status atomically
        await tx.connectionRequest.updateMany({
          where: {
            mentorId: mentorship.mentorId,
            studentId: mentorship.studentId,
            status: "PENDING",
          },
          data: {
            status: "ACCEPTED",
            respondedAt: now,
          },
        });
        await tx.connectionRequest.updateMany({
          where: {
            studentId: mentorship.studentId,
            mentorId: { not: mentorship.mentorId },
            status: "PENDING",
          },
          data: {
            status: "CANCELLED",
            respondedAt: now,
          },
        });

        // Automatically close any other pending requests sent by this student
        await tx.mentorship.updateMany({
          where: {
            studentId: mentorship.studentId,
            id: { not: mentorship.id },
            status: "PENDING",
          },
          data: {
            status: "REJECTED",
            respondedAt: now,
          },
        });

        const mentorName =
          accepted.mentor.profile?.fullName || accepted.mentor.email;
        const studentName =
          accepted.student.profile?.fullName || accepted.student.email;

        await createNotification(
          {
            recipientId: accepted.studentId,
            actorId: accepted.mentorId,
            type: "mentorship_accepted",
            title: "Mentorship request accepted",
            message: `${mentorName} accepted your mentorship request. You are now paired 1-on-1!`,
            href: "/dashboard",
          },
          tx
        );

        await createNotification(
          {
            recipientId: accepted.mentorId,
            actorId: accepted.studentId,
            type: "mentorship_accepted",
            title: "Student assigned",
            message: `${studentName} is now your assigned 1-on-1 student.`,
            href: "/mentor/students",
          },
          tx
        );

        return accepted;
      },
      { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
    );

    return res.status(200).json({
      success: true,
      message: "Mentorship request accepted.",
      mentorship: updated,
    });
  } catch (error) {
    console.error("acceptMentorship error:", error);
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
      message: "Failed to accept mentorship request.",
    });
  }
};

// PATCH /api/mentorships/:id/reject (MENTOR ONLY)
export const rejectMentorship = async (req, res) => {
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const mentorship = await tx.mentorship.findUnique({
        where: { id: req.params.id },
        include: {
          mentor: { select: safeUserSelect },
          student: { select: safeUserSelect },
        },
      });

      if (!mentorship) {
        const err = new Error("Mentorship request not found.");
        err.statusCode = 404;
        throw err;
      }

      if (mentorship.mentorId !== req.user.userId) {
        const err = new Error(
          "You are not authorized to respond to this mentorship request."
        );
        err.statusCode = 403;
        throw err;
      }

      if (mentorship.status !== "PENDING") {
        const err = new Error(
          `Cannot reject a mentorship request in ${mentorship.status} state.`
        );
        err.statusCode = 400;
        throw err;
      }

      const rejected = await tx.mentorship.update({
        where: { id: mentorship.id },
        data: {
          status: "REJECTED",
          respondedAt: new Date(),
        },
        include: {
          mentor: { select: safeUserSelect },
          student: { select: safeUserSelect },
        },
      });

      await tx.connectionRequest.updateMany({
        where: {
          mentorId: mentorship.mentorId,
          studentId: mentorship.studentId,
          status: "PENDING",
        },
        data: {
          status: "REJECTED",
          respondedAt: new Date(),
        },
      });

      const mentorName =
        rejected.mentor.profile?.fullName || rejected.mentor.email;

      await createNotification(
        {
          recipientId: rejected.studentId,
          actorId: rejected.mentorId,
          type: "mentorship_rejected",
          title: "Mentorship request declined",
          message: `${mentorName} declined your mentorship request. You can request another mentor.`,
          href: "/mentors",
        },
        tx
      );

      return rejected;
    }, { maxWait: 10000, timeout: 15000 });

    return res.status(200).json({
      success: true,
      message: "Mentorship request declined.",
      mentorship: updated,
    });
  } catch (error) {
    console.error("rejectMentorship error:", error);
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: "Failed to reject mentorship request.",
    });
  }
};

// GET /api/mentorships/students/:studentId (MENTOR ONLY - assigned students only)
export const getAssignedStudentDetail = async (req, res) => {
  try {
    const mentorship = await prisma.mentorship.findFirst({
      where: {
        mentorId: req.user.userId,
        studentId: req.params.studentId,
        status: "ACTIVE",
      },
      include: {
        student: { select: safeUserSelect },
      },
    });

    if (!mentorship) {
      return res.status(403).json({
        success: false,
        message:
          "Access denied: this student is not assigned to you.",
      });
    }

    const sessions = await prisma.session.findMany({
      where: {
        mentorId: req.user.userId,
        studentId: req.params.studentId,
      },
      include: {
        mentor: { select: safeUserSelect },
        student: { select: safeUserSelect },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      mentorship,
      student: mentorship.student,
      sessions,
    });
  } catch (error) {
    console.error("getAssignedStudentDetail error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load assigned student details.",
    });
  }
};
