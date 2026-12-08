import { prisma } from "../config/prisma.js";
import { safeUserSelect } from "../utils/mentorship.js";

// GET /api/mentors (Discover all real registered mentors)
export const listMentors = async (req, res) => {
  try {
    const { search = "", skill = "", expertise = "", availability = "", sort = "availability" } = req.query;

    const mentors = await prisma.user.findMany({
      where: { role: "MENTOR" },
      select: {
        ...safeUserSelect,
        _count: {
          select: {
            mentorRelationships: { where: { status: "ACTIVE" } },
            mentorSessions: { where: { status: "COMPLETED" } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    let studentRelationships = [];
    let studentConnRequests = [];
    if (req.user.role === "STUDENT") {
      [studentRelationships, studentConnRequests] = await Promise.all([
        prisma.mentorship.findMany({
          where: { studentId: req.user.userId },
          orderBy: { updatedAt: "desc" },
        }),
        prisma.connectionRequest.findMany({
          where: { studentId: req.user.userId, status: { in: ["PENDING", "REJECTED"] } },
          orderBy: { updatedAt: "desc" },
        }),
      ]);
    }

    const relByMentorId = new Map();
    for (const rel of studentRelationships) {
      if (!relByMentorId.has(rel.mentorId)) {
        relByMentorId.set(rel.mentorId, rel);
      }
    }
    const connByMentorId = new Map();
    for (const cr of studentConnRequests) {
      if (!connByMentorId.has(cr.mentorId)) {
        connByMentorId.set(cr.mentorId, cr);
      }
    }

    const q = String(search).trim().toLowerCase();
    const skillFilter = String(skill).trim();
    const expertiseFilter = String(expertise).trim();
    const availFilter = String(availability).trim();

    let enriched = mentors.map((m) => {
      const rel = relByMentorId.get(m.id);
      const cr = connByMentorId.get(m.id);
      let relationshipStatus = "NONE";
      let relationshipId = null;
      if (rel?.status === "ACTIVE") {
        relationshipStatus = "ACTIVE";
        relationshipId = rel.id;
      } else if (cr?.status === "PENDING") {
        relationshipStatus = "PENDING";
        relationshipId = cr.id;
      } else if (rel) {
        relationshipStatus = rel.status;
        relationshipId = rel.id;
      } else if (cr) {
        relationshipStatus = cr.status;
        relationshipId = cr.id;
      }
      return {
        id: m.id,
        publicId: m.publicId,
        email: m.email,
        role: m.role,
        createdAt: m.createdAt,
        profile: m.profile,
        activeStudentsCount: m._count.mentorRelationships,
        completedSessionsCount: m._count.mentorSessions,
        relationshipStatus,
        relationshipId,
      };
    });

    if (q) {
      enriched = enriched.filter((m) => {
        const pub = (m.publicId || "").toLowerCase();
        const name = (m.profile?.fullName || "").toLowerCase();
        const headline = (m.profile?.headline || "").toLowerCase();
        const bio = (m.profile?.bio || "").toLowerCase();
        const skills = (m.profile?.skills || []).join(" ").toLowerCase();
        const areas = (m.profile?.expertise || []).join(" ").toLowerCase();
        return (
          pub.includes(q) ||
          name.includes(q) ||
          headline.includes(q) ||
          bio.includes(q) ||
          skills.includes(q) ||
          areas.includes(q)
        );
      });
    }

    if (skillFilter && skillFilter !== "ALL") {
      enriched = enriched.filter((m) =>
        (m.profile?.skills || []).includes(skillFilter)
      );
    }

    if (expertiseFilter && expertiseFilter !== "ALL") {
      enriched = enriched.filter((m) =>
        (m.profile?.expertise || []).includes(expertiseFilter)
      );
    }

    if (availFilter && availFilter !== "ALL") {
      enriched = enriched.filter(
        (m) => (m.profile?.availabilityStatus || "Available") === availFilter
      );
    }

    const availRank = { Available: 0, Limited: 1, Busy: 2 };
    enriched.sort((a, b) => {
      if (sort === "experience" || sort === "experience_desc") {
        return (b.profile?.experienceYears || 0) - (a.profile?.experienceYears || 0);
      }
      if (sort === "sessions") {
        return (b.completedSessionsCount || 0) - (a.completedSessionsCount || 0);
      }
      if (sort === "newest") {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sort === "experience_asc") {
        return (a.profile?.experienceYears || 0) - (b.profile?.experienceYears || 0);
      }
      if (sort === "name") {
        return (a.profile?.fullName || a.email).localeCompare(
          b.profile?.fullName || b.email
        );
      }
      const rankA = availRank[a.profile?.availabilityStatus || "Available"] ?? 0;
      const rankB = availRank[b.profile?.availabilityStatus || "Available"] ?? 0;
      return rankA - rankB;
    });

    return res.status(200).json({
      success: true,
      mentors: enriched,
    });
  } catch (error) {
    console.error("listMentors error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load mentors.",
    });
  }
};

// GET /api/mentors/:id
export const getMentorById = async (req, res) => {
  try {
    const mentor = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        ...safeUserSelect,
        _count: {
          select: {
            mentorRelationships: { where: { status: "ACTIVE" } },
            mentorSessions: { where: { status: "COMPLETED" } },
          },
        },
      },
    });

    if (!mentor || mentor.role !== "MENTOR") {
      return res.status(404).json({
        success: false,
        message: "Mentor not found.",
      });
    }

    let relationship = null;
    let connRequest = null;
    if (req.user.role === "STUDENT") {
      [relationship, connRequest] = await Promise.all([
        prisma.mentorship.findFirst({
          where: {
            mentorId: mentor.id,
            studentId: req.user.userId,
          },
          orderBy: { updatedAt: "desc" },
        }),
        prisma.connectionRequest.findFirst({
          where: {
            mentorId: mentor.id,
            studentId: req.user.userId,
          },
          orderBy: { updatedAt: "desc" },
        }),
      ]);
    }

    let relationshipStatus = "NONE";
    let relationshipId = null;
    if (relationship?.status === "ACTIVE") {
      relationshipStatus = "ACTIVE";
      relationshipId = relationship.id;
    } else if (connRequest?.status === "PENDING") {
      relationshipStatus = "PENDING";
      relationshipId = connRequest.id;
    } else if (relationship) {
      relationshipStatus = relationship.status;
      relationshipId = relationship.id;
    } else if (connRequest) {
      relationshipStatus = connRequest.status;
      relationshipId = connRequest.id;
    }

    return res.status(200).json({
      success: true,
      mentor: {
        id: mentor.id,
        publicId: mentor.publicId,
        email: mentor.email,
        role: mentor.role,
        createdAt: mentor.createdAt,
        profile: mentor.profile,
        activeStudentsCount: mentor._count.mentorRelationships,
        completedSessionsCount: mentor._count.mentorSessions,
        relationshipStatus,
        relationshipId,
      },
    });
  } catch (error) {
    console.error("getMentorById error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load mentor profile.",
    });
  }
};
