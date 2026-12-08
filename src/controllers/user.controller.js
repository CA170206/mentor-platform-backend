import { prisma } from "../config/prisma.js";
import { lookupUserSelect } from "../utils/mentorship.js";
import { PUBLIC_ID_REGEX, normalizePublicId } from "../utils/publicId.js";

// GET /api/users/lookup/:publicId
export const lookupUserByPublicId = async (req, res) => {
  try {
    const normalized = normalizePublicId(req.params.publicId);

    if (!PUBLIC_ID_REGEX.test(normalized)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid ID format. Expected MEN-XXXXXXXX for mentors or STU-XXXXXXXX for students.",
      });
    }

    const caller = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { id: true, publicId: true, role: true },
    });

    if (!caller) {
      return res.status(401).json({
        success: false,
        message: "Authenticated user not found.",
      });
    }

    if (normalized === caller.publicId) {
      return res.status(400).json({
        success: false,
        message: "You cannot search or connect with your own ID.",
      });
    }

    const expectedRole = caller.role === "MENTOR" ? "STUDENT" : "MENTOR";
    if (caller.role === "MENTOR" && !normalized.startsWith("STU-")) {
      return res.status(400).json({
        success: false,
        message:
          "As a mentor, you must enter a Student ID starting with STU-.",
      });
    }
    if (caller.role === "STUDENT" && !normalized.startsWith("MEN-")) {
      return res.status(400).json({
        success: false,
        message:
          "As a student, you must enter a Mentor ID starting with MEN-.",
      });
    }

    const target = await prisma.user.findUnique({
      where: { publicId: normalized },
      select: {
        ...lookupUserSelect,
        email: true,
      },
    });

    if (!target || target.role !== expectedRole) {
      return res.status(404).json({
        success: false,
        message: `No ${expectedRole.toLowerCase()} found with ID ${normalized}.`,
      });
    }

    const mentorId = caller.role === "MENTOR" ? caller.id : target.id;
    const studentId = caller.role === "STUDENT" ? caller.id : target.id;

    const [activePair, studentActiveMentor, pendingReq, latestReq] =
      await Promise.all([
        prisma.mentorship.findFirst({
          where: { mentorId, studentId, status: "ACTIVE" },
        }),
        prisma.mentorship.findFirst({
          where: { studentId, status: "ACTIVE" },
          include: {
            mentor: {
              select: {
                id: true,
                publicId: true,
                profile: { select: { fullName: true } },
              },
            },
          },
        }),
        prisma.connectionRequest.findFirst({
          where: { mentorId, studentId, status: "PENDING" },
          orderBy: { createdAt: "desc" },
        }),
        prisma.connectionRequest.findFirst({
          where: { mentorId, studentId },
          orderBy: { updatedAt: "desc" },
        }),
      ]);

    const { email, ...safePreview } = target;
    const isConnected = Boolean(activePair);

    return res.status(200).json({
      success: true,
      user: {
        ...safePreview,
        ...(isConnected ? { email } : {}),
      },
      connectionState: {
        isConnected,
        studentAlreadyHasMentor: Boolean(studentActiveMentor),
        studentAssignedToAnotherMentor: Boolean(
          studentActiveMentor && studentActiveMentor.mentorId !== mentorId
        ),
        pendingRequest: pendingReq
          ? {
              ...pendingReq,
              direction:
                pendingReq.requestedById === caller.id ? "OUTGOING" : "INCOMING",
            }
          : null,
        latestRequest: latestReq || null,
      },
    });
  } catch (error) {
    console.error("lookupUserByPublicId error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to look up user by ID.",
    });
  }
};
