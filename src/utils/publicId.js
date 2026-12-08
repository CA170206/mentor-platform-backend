import crypto from "node:crypto";
import { prisma } from "../config/prisma.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const PUBLIC_ID_REGEX = /^(MEN|STU)-[A-Z0-9]{8}$/;

export function normalizePublicId(value) {
  if (typeof value !== "string") return "";
  return value.trim().toUpperCase();
}

export function getPublicIdPrefixForRole(role) {
  return role === "MENTOR" ? "MEN" : "STU";
}

export function generatePublicIdCandidate(role) {
  const prefix = getPublicIdPrefixForRole(role);
  const bytes = crypto.randomBytes(8);
  let suffix = "";
  for (let i = 0; i < 8; i++) {
    suffix += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

export async function generateUniquePublicId(role, db = prisma) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const candidate = generatePublicIdCandidate(role);
    const existing = await db.user.findUnique({
      where: { publicId: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw new Error("Unable to allocate a unique public user ID. Please try again.");
}
