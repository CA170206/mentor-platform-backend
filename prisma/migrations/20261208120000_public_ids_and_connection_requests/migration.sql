-- Add immutable unique publicId column to User
ALTER TABLE "User" ADD COLUMN "publicId" TEXT;

-- Safely backfill unique MEN-XXXXXXXX / STU-XXXXXXXX IDs for all existing users
DO $$
DECLARE
  rec RECORD;
  alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  prefix TEXT;
  candidate TEXT;
  i INT;
  idx INT;
BEGIN
  FOR rec IN SELECT "id", "role" FROM "User" WHERE "publicId" IS NULL LOOP
    prefix := CASE WHEN rec."role" = 'MENTOR' THEN 'MEN-' ELSE 'STU-' END;
    LOOP
      candidate := prefix;
      FOR i IN 1..8 LOOP
        idx := 1 + floor(random() * length(alphabet))::INT;
        candidate := candidate || substr(alphabet, idx, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "User" u WHERE u."publicId" = candidate);
    END LOOP;

    UPDATE "User" SET "publicId" = candidate WHERE "id" = rec."id";
  END LOOP;
END $$;

ALTER TABLE "User" ALTER COLUMN "publicId" SET NOT NULL;
CREATE UNIQUE INDEX "User_publicId_key" ON "User"("publicId");

-- Create ConnectionRequestStatus enum
CREATE TYPE "ConnectionRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED');

-- Create ConnectionRequest table
CREATE TABLE "ConnectionRequest" (
    "id" TEXT NOT NULL,
    "mentorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "ConnectionRequestStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectionRequest_pkey" PRIMARY KEY ("id")
);

-- Preserve any pre-existing Mentorship rows as corresponding ConnectionRequest audit records
INSERT INTO "ConnectionRequest" ("id", "mentorId", "studentId", "requestedById", "status", "note", "respondedAt", "createdAt", "updatedAt")
SELECT
  'cr_' || "id",
  "mentorId",
  "studentId",
  "studentId",
  CASE
    WHEN "status" = 'PENDING' THEN 'PENDING'::"ConnectionRequestStatus"
    WHEN "status" = 'REJECTED' THEN 'REJECTED'::"ConnectionRequestStatus"
    ELSE 'ACCEPTED'::"ConnectionRequestStatus"
  END,
  "note",
  "respondedAt",
  "createdAt",
  "updatedAt"
FROM "Mentorship";

-- Indexes & DB-level constraints
CREATE INDEX "ConnectionRequest_mentorId_status_idx" ON "ConnectionRequest"("mentorId", "status");
CREATE INDEX "ConnectionRequest_studentId_status_idx" ON "ConnectionRequest"("studentId", "status");
CREATE INDEX "ConnectionRequest_requestedById_status_idx" ON "ConnectionRequest"("requestedById", "status");
CREATE INDEX "ConnectionRequest_mentorId_studentId_idx" ON "ConnectionRequest"("mentorId", "studentId");

-- Prevent duplicate PENDING connection requests for the same mentor-student pair regardless of direction
CREATE UNIQUE INDEX "ConnectionRequest_pair_pending_unique" ON "ConnectionRequest"("mentorId", "studentId") WHERE "status" = 'PENDING';

-- Foreign keys
ALTER TABLE "ConnectionRequest" ADD CONSTRAINT "ConnectionRequest_mentorId_fkey" FOREIGN KEY ("mentorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConnectionRequest" ADD CONSTRAINT "ConnectionRequest_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConnectionRequest" ADD CONSTRAINT "ConnectionRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
