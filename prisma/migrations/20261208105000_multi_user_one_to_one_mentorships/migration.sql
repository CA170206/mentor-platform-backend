-- CreateEnum
CREATE TYPE "MentorshipStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'ENDED');

-- CreateTable
CREATE TABLE "Mentorship" (
    "id" TEXT NOT NULL,
    "mentorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" "MentorshipStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Mentorship_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "mentorshipId" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN "mentorshipId" TEXT;

-- Preserve existing MentorshipPair records as ACTIVE Mentorship rows
INSERT INTO "Mentorship" ("id", "mentorId", "studentId", "status", "respondedAt", "createdAt", "updatedAt")
SELECT "id", "mentorId", "studentId", 'ACTIVE'::"MentorshipStatus", "createdAt", "createdAt", "updatedAt"
FROM "MentorshipPair";

-- Link existing sessions/messages to migrated Mentorship rows where applicable
UPDATE "Session" s
SET "mentorshipId" = m."id"
FROM "Mentorship" m
WHERE s."mentorId" = m."mentorId" AND s."studentId" = m."studentId";

UPDATE "Message" msg
SET "mentorshipId" = m."id"
FROM "Mentorship" m
WHERE msg."sessionId" IS NULL
  AND (
    (msg."senderId" = m."mentorId" AND msg."receiverId" = m."studentId")
    OR (msg."senderId" = m."studentId" AND msg."receiverId" = m."mentorId")
  );

-- DropForeignKey
ALTER TABLE "MentorshipPair" DROP CONSTRAINT "MentorshipPair_mentorId_fkey";

-- DropForeignKey
ALTER TABLE "MentorshipPair" DROP CONSTRAINT "MentorshipPair_studentId_fkey";

-- DropTable
DROP TABLE "MentorshipPair";

-- CreateIndex
CREATE INDEX "Mentorship_mentorId_status_idx" ON "Mentorship"("mentorId", "status");

-- CreateIndex
CREATE INDEX "Mentorship_studentId_status_idx" ON "Mentorship"("studentId", "status");

-- CreateIndex
CREATE INDEX "Mentorship_mentorId_studentId_idx" ON "Mentorship"("mentorId", "studentId");

-- Enforce at most ONE ACTIVE mentor per student at the database level
CREATE UNIQUE INDEX "Mentorship_student_active_unique" ON "Mentorship"("studentId") WHERE "status" = 'ACTIVE';

-- Prevent duplicate PENDING or ACTIVE mentorship relationships between the same pair
CREATE UNIQUE INDEX "Mentorship_pair_open_unique" ON "Mentorship"("mentorId", "studentId") WHERE "status" IN ('PENDING', 'ACTIVE');

-- CreateIndex
CREATE INDEX "Message_mentorshipId_createdAt_idx" ON "Message"("mentorshipId", "createdAt");

-- CreateIndex
CREATE INDEX "Session_mentorshipId_idx" ON "Session"("mentorshipId");

-- AddForeignKey
ALTER TABLE "Mentorship" ADD CONSTRAINT "Mentorship_mentorId_fkey" FOREIGN KEY ("mentorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mentorship" ADD CONSTRAINT "Mentorship_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_mentorshipId_fkey" FOREIGN KEY ("mentorshipId") REFERENCES "Mentorship"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_mentorshipId_fkey" FOREIGN KEY ("mentorshipId") REFERENCES "Mentorship"("id") ON DELETE CASCADE ON UPDATE CASCADE;
