import { prisma } from "../config/prisma.js";
import {
  getActiveMentorshipForStudent,
  getActiveMentorshipsForMentor,
  safeUserSelect,
} from "../utils/mentorship.js";

// GET /api/dashboard (strictly scoped to authenticated user)
export const getDashboardStats = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: safeUserSelect,
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const sessionWhere =
      user.role === "MENTOR"
        ? { mentorId: user.id }
        : { studentId: user.id };

    const [sessions, notifications, unreadNotifications] = await Promise.all([
      prisma.session.findMany({
        where: sessionWhere,
        include: {
          mentor: { select: safeUserSelect },
          student: { select: safeUserSelect },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.notification.findMany({
        where: { recipientId: user.id },
        orderBy: { createdAt: "desc" },
        take: 6,
      }),
      prisma.notification.count({
        where: { recipientId: user.id, isRead: false },
      }),
    ]);

    const totalSessions = sessions.length;
    const pendingSessions = sessions.filter((s) => s.status === "PENDING").length;
    const activeSessions = sessions.filter((s) => s.status === "ACTIVE").length;
    const completedSessions = sessions.filter((s) => s.status === "COMPLETED");

    let totalMentorshipMinutes = 0;
    for (const s of completedSessions) {
      if (s.startedAt && s.endedAt) {
        const diffMs = Math.max(
          0,
          new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()
        );
        totalMentorshipMinutes += Math.round(diffMs / 60000);
      }
    }

    let assignedPartner = null;
    let assignedStudents = [];
    let pendingMentorshipRequestsCount = 0;

    if (user.role === "STUDENT") {
      const [activeMentorship, pendingReqs] = await Promise.all([
        getActiveMentorshipForStudent(user.id),
        prisma.connectionRequest.count({
          where: {
            studentId: user.id,
            status: "PENDING",
            requestedById: { not: user.id },
          },
        }),
      ]);
      assignedPartner = activeMentorship?.mentor || null;
      pendingMentorshipRequestsCount = pendingReqs;
    } else {
      const [activeList, pendingReqs] = await Promise.all([
        getActiveMentorshipsForMentor(user.id),
        prisma.connectionRequest.count({
          where: {
            mentorId: user.id,
            status: "PENDING",
            requestedById: { not: user.id },
          },
        }),
      ]);
      assignedStudents = activeList.map((m) => m.student);
      pendingMentorshipRequestsCount = pendingReqs;
    }

    return res.status(200).json({
      success: true,
      stats: {
        totalSessions,
        pendingSessions,
        activeSessions,
        completedSessions: completedSessions.length,
        upcomingSessions: pendingSessions + activeSessions,
        totalMentorshipMinutes,
        totalMentorshipHours: Number((totalMentorshipMinutes / 60).toFixed(1)),
        unreadNotifications,
        assignedStudentsCount: assignedStudents.length,
        pendingMentorshipRequestsCount,
      },
      assignedPartner,
      assignedStudents,
      sessions,
      latestNotifications: notifications,
    });
  } catch (error) {
    console.error("getDashboardStats error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load dashboard statistics.",
    });
  }
};
