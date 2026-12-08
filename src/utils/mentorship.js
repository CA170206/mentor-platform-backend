import { prisma } from "../config/prisma.js";

export const safeUserSelect = {
  id: true,
  publicId: true,
  email: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  profile: true,
};

export const lookupUserSelect = {
  id: true,
  publicId: true,
  role: true,
  createdAt: true,
  profile: {
    select: {
      id: true,
      fullName: true,
      bio: true,
      avatarUrl: true,
      skills: true,
      headline: true,
      education: true,
      interests: true,
      learningGoals: true,
      experienceYears: true,
      expertise: true,
      availabilityStatus: true,
      sessionDurationMinutes: true,
    },
  },
};

export async function getActiveMentorshipForStudent(studentId, tx = prisma) {
  return tx.mentorship.findFirst({
    where: {
      studentId,
      status: "ACTIVE",
    },
    include: {
      mentor: { select: safeUserSelect },
      student: { select: safeUserSelect },
    },
  });
}

export async function getActiveMentorshipsForMentor(mentorId, tx = prisma) {
  return tx.mentorship.findMany({
    where: {
      mentorId,
      status: "ACTIVE",
    },
    include: {
      mentor: { select: safeUserSelect },
      student: { select: safeUserSelect },
    },
    orderBy: { respondedAt: "desc" },
  });
}

export async function requireActiveMentorshipBetween(
  mentorId,
  studentId,
  tx = prisma
) {
  const mentorship = await tx.mentorship.findFirst({
    where: {
      mentorId,
      studentId,
      status: "ACTIVE",
    },
    include: {
      mentor: { select: safeUserSelect },
      student: { select: safeUserSelect },
    },
  });

  if (!mentorship) {
    const err = new Error(
      "No active one-to-one mentorship relationship exists between this mentor and student."
    );
    err.statusCode = 403;
    throw err;
  }

  return mentorship;
}

export async function requireActiveMentorshipByUserPair(
  userId,
  partnerId,
  tx = prisma
) {
  const mentorship = await tx.mentorship.findFirst({
    where: {
      status: "ACTIVE",
      OR: [
        { mentorId: userId, studentId: partnerId },
        { mentorId: partnerId, studentId: userId },
      ],
    },
    include: {
      mentor: { select: safeUserSelect },
      student: { select: safeUserSelect },
    },
  });

  if (!mentorship) {
    const err = new Error(
      "Access denied: no active mentorship relationship exists with this user."
    );
    err.statusCode = 403;
    throw err;
  }

  const counterpart =
    mentorship.mentorId === userId ? mentorship.student : mentorship.mentor;
  return { mentorship, counterpart };
}

export async function createNotification(
  { recipientId, actorId = null, type, title, message, href = null },
  tx = prisma
) {
  if (!recipientId) return null;
  return tx.notification.create({
    data: {
      recipientId,
      actorId,
      type,
      title,
      message,
      href,
    },
  });
}
