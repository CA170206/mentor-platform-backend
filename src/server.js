
import "dotenv/config";

import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";

import { prisma } from "./config/prisma.js";
import { setupRoomSocket } from "./realtime/roomSocket.js";

import authRoutes from "./routes/auth.routes.js";
import profileRoutes from "./routes/profile.routes.js";
import userRoutes from "./routes/user.routes.js";
import mentorRoutes from "./routes/mentor.routes.js";
import mentorshipRoutes from "./routes/mentorship.routes.js";
import connectionRoutes from "./routes/connection.routes.js";
import sessionRoutes from "./routes/session.routes.js";
import executionRoutes from "./routes/execution.routes.js";
import messageRoutes from "./routes/message.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";

const app = express();

// Trust Render's reverse proxy.
app.set("trust proxy", 1);

// -----------------------------
// CORS CONFIGURATION
// -----------------------------

const normalizeOrigin = (value) => {
  if (typeof value !== "string" || !value.trim()) return null;

  return value.trim().replace(/\/+$/, "");
};

const allowedOrigins = new Set(
  [
    "http://localhost:3000",
    "https://mentor-platform-frontend-kappa.vercel.app",
    process.env.CLIENT_URL,
    ...(process.env.CORS_ORIGINS || "").split(","),
  ]
    .map(normalizeOrigin)
    .filter(Boolean)
);

app.use(
  cors({
    origin(origin, callback) {
      // Allow requests without an Origin header (health checks, server-to-server).
      if (!origin) return callback(null, true);

      const normalizedOrigin = normalizeOrigin(origin);

      if (allowedOrigins.has(normalizedOrigin)) {
        return callback(null, true);
      }

      console.warn("Blocked CORS origin:", normalizedOrigin);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// -----------------------------
// SECURITY & GENERAL MIDDLEWARE
// -----------------------------

app.use(helmet());
app.use(express.json());
app.use(cookieParser());
app.use(morgan("dev"));

// -----------------------------
// ROOT & HEALTH CHECKS
// -----------------------------

app.get("/", (req, res) => {
  res.status(200).send("Mentor Platform Backend is running!");
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Mentor Platform API is running!",
    environment: process.env.NODE_ENV || "development",
  });
});

// -----------------------------
// API ROUTES
// -----------------------------

app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/users", userRoutes);
app.use("/api/mentors", mentorRoutes);
app.use("/api/mentorships", mentorshipRoutes);
app.use("/api/connections", connectionRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/execution", executionRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/dashboard", dashboardRoutes);

// -----------------------------
// DATABASE HEALTH CHECK
// -----------------------------

app.get("/api/db-check", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      success: true,
      message: "Neon PostgreSQL connected successfully!",
    });
  } catch (error) {
    console.error("Database health check failed:", error.message);

    res.status(500).json({
      success: false,
      message: "Database connection failed",
    });
  }
});

// -----------------------------
// HTTP SERVER + SOCKET.IO
// -----------------------------

const PORT = Number(process.env.PORT) || 5000;

const httpServer = http.createServer(app);

// Attach Socket.IO to the SAME HTTP server with matching CORS origins.
setupRoomSocket(httpServer, app, { allowedOrigins });

// -----------------------------
// START SERVER
// -----------------------------

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log("-----------------------------------");
  console.log("Mentor Platform Backend Started");
  console.log(`Port: ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
  console.log("Socket.IO: Enabled");
  console.log("-----------------------------------");
});

// Handle server errors.
httpServer.on("error", (error) => {
  console.error("HTTP Server Error:", error);

  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use.`);
  }

  process.exit(1);
});

export default app;
