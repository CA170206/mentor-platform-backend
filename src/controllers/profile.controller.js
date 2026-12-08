import { prisma } from "../config/prisma.js";
import {
  createNotification,
  getActiveMentorshipForStudent,
  getActiveMentorshipsForMentor,
  safeUserSelect,
} from "../utils/mentorship.js";

function sanitizeStringArray(val) {
  if (!Array.isArray(val)) return undefined;
  return val
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .slice(0, 25);
}

export const getMyProfile = async (req, res) => {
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

    let assignedPartner = null;
    if (user.role === "STUDENT") {
      const m = await getActiveMentorshipForStudent(user.id);
      assignedPartner = m?.mentor || null;
    }

    return res.status(200).json({
      success: true,
      user: {
        ...user,
        assignedPartner,
      },
    });
  } catch (error) {
    console.error("getMyProfile error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load profile.",
    });
  }
};

export const updateMyProfile = async (req, res) => {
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

    const {
      fullName,
      bio,
      avatarUrl,
      skills,
      headline,
      education,
      interests,
      learningGoals,
      experienceYears,
      expertise,
      availabilityStatus,
      availabilitySchedule,
      sessionDurationMinutes,
    } = req.body;

    if (fullName !== undefined) {
      if (typeof fullName !== "string" || fullName.trim().length < 2) {
        return res.status(400).json({
          success: false,
          message: "Full name must contain at least 2 characters.",
        });
      }
    }

    const data = {};

    if (fullName !== undefined) data.fullName = fullName.trim();
    if (bio !== undefined) {
      data.bio = typeof bio === "string" && bio.trim() ? bio.trim() : null;
    }
    if (avatarUrl !== undefined) {
      data.avatarUrl =
        typeof avatarUrl === "string" && avatarUrl.trim()
          ? avatarUrl.trim()
          : null;
    }

    const parsedSkills = sanitizeStringArray(skills);
    if (parsedSkills !== undefined) data.skills = parsedSkills;

    if (user.role === "STUDENT") {
      if (education !== undefined) {
        data.education =
          typeof education === "string" && education.trim()
            ? education.trim()
            : null;
      }
      if (learningGoals !== undefined) {
        data.learningGoals =
          typeof learningGoals === "string" && learningGoals.trim()
            ? learningGoals.trim()
            : null;
      }
      const parsedInterests = sanitizeStringArray(interests);
      if (parsedInterests !== undefined) data.interests = parsedInterests;
    }

    if (user.role === "MENTOR") {
      if (headline !== undefined) {
        data.headline =
          typeof headline === "string" && headline.trim()
            ? headline.trim()
            : null;
      }
      if (experienceYears !== undefined && experienceYears !== null) {
        const yrs = Number(experienceYears);
        if (!Number.isFinite(yrs) || yrs < 0 || yrs > 60) {
          return res.status(400).json({
            success: false,
            message: "Experience years must be between 0 and 60.",
          });
        }
        data.experienceYears = Math.floor(yrs);
      }
      const parsedExpertise = sanitizeStringArray(expertise);
      if (parsedExpertise !== undefined) data.expertise = parsedExpertise;

      if (availabilityStatus !== undefined) {
        if (!["Available", "Limited", "Busy"].includes(availabilityStatus)) {
          return res.status(400).json({
            success: false,
            message: "Invalid availability status.",
          });
        }
        data.availabilityStatus = availabilityStatus;
      }

      if (availabilitySchedule !== undefined) {
        data.availabilitySchedule = availabilitySchedule;
      }

      if (sessionDurationMinutes !== undefined) {
        const mins = Number(sessionDurationMinutes);
        if (!Number.isFinite(mins) || mins < 15 || mins > 180) {
          return res.status(400).json({
            success: false,
            message: "Session duration must be between 15 and 180 minutes.",
          });
        }
        data.sessionDurationMinutes = Math.floor(mins);
      }
    }

    const updatedProfile = await prisma.profile.upsert({
      where: { userId: user.id },
      update: data,
      create: {
        userId: user.id,
        fullName: data.fullName || user.profile?.fullName || "MentorHub User",
        ...data,
      },
    });

    await createNotification({
      recipientId: user.id,
      actorId: user.id,
      type: "profile",
      title: "Profile updated",
      message: "Your MentorHub profile changes were saved.",
      href: user.role === "MENTOR" ? "/mentor/profile" : "/profile",
    });

    let assignedPartner = null;
    if (user.role === "STUDENT") {
      const active = await getActiveMentorshipForStudent(user.id);
      assignedPartner = active?.mentor || null;
      if (assignedPartner) {
        await createNotification({
          recipientId: assignedPartner.id,
          actorId: user.id,
          type: "profile",
          title: "Student updated their profile",
          message: `${updatedProfile.fullName} updated their profile details.`,
          href: `/mentor/students`,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      user: {
        ...user,
        profile: updatedProfile,
        assignedPartner,
      },
    });
  } catch (error) {
    console.error("updateMyProfile error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update profile.",
    });
  }
};

export const getAssignedPartner = async (req, res) => {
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

    if (user.role === "STUDENT") {
      const mentorship = await getActiveMentorshipForStudent(user.id);
      if (!mentorship) {
        return res.status(200).json({
          success: true,
          partner: null,
          partners: [],
          message: "You do not have an assigned mentor yet.",
        });
      }

      const completedCount = await prisma.session.count({
        where: {
          mentorId: mentorship.mentorId,
          studentId: user.id,
          status: "COMPLETED",
        },
      });

      return res.status(200).json({
        success: true,
        partner: {
          ...mentorship.mentor,
          completedSessionsCount: completedCount,
        },
        partners: [mentorship.mentor],
      });
    }

    const activeList = await getActiveMentorshipsForMentor(user.id);
    const partners = activeList.map((m) => m.student);

    return res.status(200).json({
      success: true,
      partner: partners[0] || null,
      partners,
    });
  } catch (error) {
    console.error("getAssignedPartner error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load assigned relationship.",
    });
  }
};
