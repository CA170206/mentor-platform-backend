import "dotenv/config";

import { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaNeon } from "@prisma/adapter-neon";

const globalForPrisma = globalThis;

function createPrismaClient() {
  const adapter = new PrismaNeon({
    connectionString: process.env.DATABASE_URL,
  });

  return new PrismaClient({
    adapter,
  });
}

export const prisma =
  globalForPrisma.__mentorhubPrisma ??
  (globalForPrisma.__mentorhubPrisma = createPrismaClient());
