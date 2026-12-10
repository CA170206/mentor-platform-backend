import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { prisma } from "../config/prisma.js";
import { getIceServersConfig } from "../config/ice.js";
import { LANGUAGE_BY_KEY } from "../config/languages.js";

const MAX_COLLAB_CODE_CHARS = 65536;

// Track per-session room state strictly in memory (DB holds snapshots & messages)
const sessionRooms = new Map();
const pendingRoomInits = new Map();

function parseCookieHeader(cookieHeader = "") {
  const cookies = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function getParticipantSummary(room) {
  return Array.from(room.participants.values()).map((p) => ({
    userId: p.userId,
    publicId: p.publicId,
    fullName: p.fullName,
    role: p.role,
    micEnabled: p.micEnabled,
    camEnabled: p.camEnabled,
    screenSharing: p.screenSharing,
  }));
}

async function getOrCreateRoomState(sessionId) {
  const existing = sessionRooms.get(sessionId);
  if (existing) return existing;

  let initPromise = pendingRoomInits.get(sessionId);
  if (!initPromise) {
    initPromise = (async () => {
      const latestSnapshot = await prisma.codeSnapshot.findFirst({
        where: { sessionId },
        orderBy: { createdAt: "desc" },
      });

      const alreadyCreated = sessionRooms.get(sessionId);
      if (alreadyCreated) return alreadyCreated;

      const defaultLang = LANGUAGE_BY_KEY.get("python");
      const initialLanguage =
        latestSnapshot?.language && LANGUAGE_BY_KEY.has(latestSnapshot.language)
          ? latestSnapshot.language
          : "python";
      const initialCode =
        latestSnapshot?.code ??
        LANGUAGE_BY_KEY.get(initialLanguage)?.defaultCode ??
        defaultLang.defaultCode;

      const room = {
        sessionId,
        code: initialCode,
        language: initialLanguage,
        version: 1,
        editorBy: null,
        participants: new Map(),
      };

      sessionRooms.set(sessionId, room);
      return room;
    })().finally(() => {
      pendingRoomInits.delete(sessionId);
    });
    pendingRoomInits.set(sessionId, initPromise);
  }

  return initPromise;
}

function normalizeOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim().replace(/\/+$/, "");
}

export function setupRoomSocket(httpServer, app, options = {}) {
  const defaultOrigins = new Set(
    [
      "http://localhost:3000",
      "https://mentor-platform-frontend-kappa.vercel.app",
      process.env.CLIENT_URL,
      ...(process.env.CORS_ORIGINS || "").split(","),
    ]
      .map(normalizeOrigin)
      .filter(Boolean)
  );

  const allowedOrigins = options.allowedOrigins || defaultOrigins;

  const io = new Server(httpServer, {
    path: "/socket.io/",
    pingInterval: 20000,
    pingTimeout: 30000,
    connectTimeout: 45000,
    cors: {
      origin(origin, callback) {
        if (!origin) return callback(null, true);

        const normalized = normalizeOrigin(origin);

        if (allowedOrigins.has(normalized)) {
          return callback(null, true);
        }

        console.warn(`[Socket.IO CORS] Blocked origin: ${normalized}`);
        return callback(null, false);
      },
      credentials: true,
      methods: ["GET", "POST"],
    },
  });

  io.engine.on("connection_error", (err) => {
    console.error("[Socket.IO Engine connection_error]", {
      code: err?.code,
      message: err?.message,
      method: err?.req?.method,
      url: err?.req?.url,
      origin: err?.req?.headers?.origin,
    });
  });

  app.set("io", io);

  // Authenticate every WebSocket connection via HTTP-only cookie
  // OR verified short-lived socket handshake token.
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(
        socket.request.headers.cookie || ""
      );

      const cookieToken = cookies.mentor_token;

      const handshakeToken =
        typeof socket.handshake.auth?.token === "string"
          ? socket.handshake.auth.token.trim()
          : "";

      const token = cookieToken || handshakeToken;

      if (!token) {
        console.warn(
          "[Socket.IO Auth] Rejected handshake: no cookie or auth token",
          {
            socketId: socket.id,
            transport: socket.conn?.transport?.name,
            origin: socket.handshake.headers?.origin,
            hasCookieHeader: Boolean(socket.request.headers.cookie),
          }
        );

        return next(new Error("Authentication cookie missing."));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (decoded.purpose && decoded.purpose !== "socket") {
        console.warn(
          "[Socket.IO Auth] Rejected handshake: invalid token purpose",
          {
            socketId: socket.id,
          }
        );

        return next(new Error("Invalid or expired session token."));
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          publicId: true,
          role: true,
          email: true,
          profile: {
            select: {
              fullName: true,
            },
          },
        },
      });

      if (!user) {
        console.warn(
          "[Socket.IO Auth] Rejected handshake: user not found",
          {
            socketId: socket.id,
            userId: decoded.userId,
          }
        );

        return next(new Error("Authenticated user not found."));
      }

      socket.user = {
        userId: user.id,
        publicId: user.publicId,
        role: user.role,
        fullName: user.profile?.fullName || user.email,
      };

      next();
    } catch (err) {
      console.error(
        "[Socket.IO Auth] Handshake verification failed:",
        {
          socketId: socket.id,
          message: err?.message || "Verification error",
          stack: err?.stack,
        }
      );

      next(new Error("Invalid or expired session token."));
    }
  });

  io.on("connection", (socket) => {
    let joinedSessionId = null;

    console.info("[Socket.IO Connect]", {
      socketId: socket.id,
      transport: socket.conn?.transport?.name,
      userId: socket.user.userId,
      role: socket.user.role,
    });

    socket.conn?.on("upgrade", (transport) => {
      console.info("[Socket.IO Upgrade]", {
        socketId: socket.id,
        transport: transport?.name,
        userId: socket.user.userId,
        role: socket.user.role,
      });
    });

    socket.on("error", (err) => {
      console.error("[Socket.IO Socket Error]", {
        socketId: socket.id,
        userId: socket.user.userId,
        message: err?.message,
        stack: err?.stack,
      });
    });

    const cleanupMembership = (sessionId) => {
      if (!sessionId) return;

      const room = sessionRooms.get(sessionId);
      if (!room) return;

      const current = room.participants.get(socket.user.userId);

      if (current && current.socketId === socket.id) {
        room.participants.delete(socket.user.userId);

        socket.leave(`session:${sessionId}`);

        io.to(`session:${sessionId}`).emit("room:peer-left", {
          userId: socket.user.userId,
          role: socket.user.role,
        });

        io.to(`session:${sessionId}`).emit("room:participants", {
          participants: getParticipantSummary(room),
        });
      }

      if (room.participants.size === 0) {
        // Keep room collab buffer briefly cached, or reset if completed.
      }
    };

    socket.on("room:join", async ({ sessionId } = {}) => {
      try {
        if (
          typeof sessionId !== "string" ||
          !sessionId.trim()
        ) {
          socket.emit("room:error", {
            message: "Valid sessionId is required.",
          });
          return;
        }

        const session = await prisma.session.findUnique({
          where: { id: sessionId.trim() },
          select: {
            id: true,
            status: true,
            mentorId: true,
            studentId: true,
            mentorshipId: true,
          },
        });

        if (!session) {
          socket.emit("room:error", {
            message: "Session not found.",
          });
          return;
        }

        const userId = socket.user.userId;

        if (
          session.mentorId !== userId &&
          session.studentId !== userId
        ) {
          socket.emit("room:error", {
            message:
              "Access denied: you are not a participant of this session.",
          });
          return;
        }

        if (session.studentId) {
          const mentorship = await prisma.mentorship.findFirst({
            where: {
              mentorId: session.mentorId,
              studentId: session.studentId,
              status: "ACTIVE",
            },
            select: {
              id: true,
            },
          });

          if (
            !mentorship &&
            session.status !== "COMPLETED"
          ) {
            socket.emit("room:error", {
              message:
                "No active 1-on-1 mentorship relationship authorizes this room.",
            });
            return;
          }
        }

        if (
          joinedSessionId &&
          joinedSessionId !== session.id
        ) {
          cleanupMembership(joinedSessionId);
        }

        const room = await getOrCreateRoomState(session.id);

        // Enforce strictly max 2 distinct participants (mentor + student).
        if (
          !room.participants.has(userId) &&
          room.participants.size >= 2
        ) {
          socket.emit("room:error", {
            message:
              "This mentorship room already has two active participants.",
          });
          return;
        }

        // Only announce a peer arrival when this is a genuinely new socket
        // for the participant. Repeated room:join events from the same socket
        // must not trigger duplicate WebRTC offers on the other participant.
        const existingEntry = room.participants.get(userId);

        const isNewSocketForParticipant =
          !existingEntry ||
          existingEntry.socketId !== socket.id;

        // If the same user already had an older tab/socket open,
        // supersede it cleanly.
        if (
          existingEntry &&
          existingEntry.socketId !== socket.id
        ) {
          const prevSocket = io.sockets.sockets.get(
            existingEntry.socketId
          );

          prevSocket?.leave(`session:${session.id}`);
        }

        room.participants.set(userId, {
          socketId: socket.id,
          userId,
          publicId: socket.user.publicId,
          role: socket.user.role,
          fullName: socket.user.fullName,
          micEnabled: existingEntry?.micEnabled ?? false,
          camEnabled: existingEntry?.camEnabled ?? false,
          screenSharing: existingEntry?.screenSharing ?? false,
        });

        joinedSessionId = session.id;

        socket.join(`session:${session.id}`);

        const iceConfig = await getIceServersConfig(userId);

        const {
          iceServers,
          turnConfigured,
          turnProvider,
          iceTransportPolicy,
        } = iceConfig;

        const participants = getParticipantSummary(room);

        socket.emit("room:joined", {
          sessionId: session.id,
          status: session.status,
          selfUserId: userId,
          iceServers,
          turnConfigured,
          turnProvider,
          iceTransportPolicy,
          participants,
          collab: {
            code: room.code,
            language: room.language,
            version: room.version,
          },
        });

        console.info("[Socket.IO Room Joined]", {
          socketId: socket.id,
          transport: socket.conn?.transport?.name,
          sessionId: session.id,
          userId,
          role: socket.user.role,
          participantsCount: participants.length,
        });

        // Do not emit duplicate peer-joined events for repeated joins
        // from the same socket.
        if (isNewSocketForParticipant) {
          socket.to(`session:${session.id}`).emit(
            "room:peer-joined",
            {
              userId,
              publicId: socket.user.publicId,
              role: socket.user.role,
              fullName: socket.user.fullName,
            }
          );
        }

        io.to(`session:${session.id}`).emit(
          "room:participants",
          {
            participants,
          }
        );
      } catch (err) {
        console.error("room:join error:", err);

        socket.emit("room:error", {
          message:
            "Failed to join live mentorship signaling room.",
        });
      }
    });

    // Strict participant verification helper for room events.
    const ensureJoined = (sessionId) => {
      if (
        !sessionId ||
        joinedSessionId !== sessionId
      ) {
        return null;
      }

      const room = sessionRooms.get(sessionId);
      if (!room) return null;

      const member = room.participants.get(socket.user.userId);

      if (
        !member ||
        member.socketId !== socket.id
      ) {
        return null;
      }

      return room;
    };

    socket.on("webrtc:offer", ({ sessionId, sdp } = {}) => {
      const room = ensureJoined(sessionId);

      if (!room || !sdp) return;

      socket.to(`session:${sessionId}`).emit(
        "webrtc:offer",
        {
          fromUserId: socket.user.userId,
          sdp,
        }
      );
    });

    socket.on("webrtc:answer", ({ sessionId, sdp } = {}) => {
      const room = ensureJoined(sessionId);

      if (!room || !sdp) return;

      socket.to(`session:${sessionId}`).emit(
        "webrtc:answer",
        {
          fromUserId: socket.user.userId,
          sdp,
        }
      );
    });

    socket.on(
      "webrtc:ice-candidate",
      ({ sessionId, candidate } = {}) => {
        const room = ensureJoined(sessionId);

        if (!room || !candidate) return;

        socket.to(`session:${sessionId}`).emit(
          "webrtc:ice-candidate",
          {
            fromUserId: socket.user.userId,
            candidate,
          }
        );
      }
    );

    socket.on(
      "webrtc:renegotiate-request",
      ({ sessionId, resetPeer } = {}) => {
        const room = ensureJoined(sessionId);

        if (!room) return;

        socket.to(`session:${sessionId}`).emit(
          "webrtc:renegotiate-request",
          {
            fromUserId: socket.user.userId,
            resetPeer: Boolean(resetPeer),
          }
        );
      }
    );

    socket.on(
      "webrtc:status",
      ({ sessionId, status } = {}) => {
        const room = ensureJoined(sessionId);

        if (
          !room ||
          typeof status !== "string"
        ) {
          return;
        }

        const allowed = new Set([
          "idle",
          "connecting",
          "connected",
          "reconnecting",
          "failed",
          "disconnected",
        ]);

        if (!allowed.has(status)) return;

        socket.to(`session:${sessionId}`).emit(
          "webrtc:peer-status",
          {
            fromUserId: socket.user.userId,
            status,
          }
        );
      }
    );

    socket.on(
      "media:state",
      ({
        sessionId,
        micEnabled,
        camEnabled,
        screenSharing,
      } = {}) => {
        const room = ensureJoined(sessionId);

        if (!room) return;

        const member = room.participants.get(
          socket.user.userId
        );

        if (!member) return;

        if (typeof micEnabled === "boolean") {
          member.micEnabled = micEnabled;
        }

        if (typeof camEnabled === "boolean") {
          member.camEnabled = camEnabled;
        }

        if (typeof screenSharing === "boolean") {
          member.screenSharing = screenSharing;
        }

        const payload = {
          userId: socket.user.userId,
          micEnabled: member.micEnabled,
          camEnabled: member.camEnabled,
          screenSharing: member.screenSharing,
        };

        socket.to(`session:${sessionId}`).emit(
          "media:peer-state",
          payload
        );

        io.to(`session:${sessionId}`).emit(
          "room:participants",
          {
            participants: getParticipantSummary(room),
          }
        );
      }
    );

    socket.on(
      "code:sync-change",
      ({
        sessionId,
        code,
        language,
        baseVersion,
      } = {}) => {
        const room = ensureJoined(sessionId);

        if (
          !room ||
          typeof code !== "string"
        ) {
          return;
        }

        if (code.length > MAX_COLLAB_CODE_CHARS) {
          return;
        }

        const cleanLang =
          typeof language === "string" &&
            LANGUAGE_BY_KEY.has(language)
            ? language
            : room.language;

        const conflictDetected =
          typeof baseVersion === "number" &&
          baseVersion !== room.version;

        room.code = code;
        room.language = cleanLang;
        room.version += 1;

        room.editorBy = {
          userId: socket.user.userId,
          fullName: socket.user.fullName,
        };

        socket.emit("code:ack", {
          version: room.version,
          conflictDetected,
        });

        socket.to(`session:${sessionId}`).emit(
          "code:remote-update",
          {
            code: room.code,
            language: room.language,
            version: room.version,
            fromUserId: socket.user.userId,
            fromName: socket.user.fullName,
            conflictDetected,
          }
        );
      }
    );

    socket.on(
      "language:change",
      ({ sessionId, language, code } = {}) => {
        const room = ensureJoined(sessionId);

        if (
          !room ||
          typeof language !== "string" ||
          !LANGUAGE_BY_KEY.has(language)
        ) {
          return;
        }

        room.language = language;

        if (
          typeof code === "string" &&
          code.length <= MAX_COLLAB_CODE_CHARS
        ) {
          room.code = code;
        }

        room.version += 1;

        io.to(`session:${sessionId}`).emit(
          "language:remote-update",
          {
            language: room.language,
            code:
              typeof code === "string"
                ? room.code
                : undefined,
            version: room.version,
            fromUserId: socket.user.userId,
            fromName: socket.user.fullName,
          }
        );
      }
    );

    socket.on("room:leave", ({ sessionId } = {}) => {
      cleanupMembership(
        sessionId || joinedSessionId
      );

      joinedSessionId = null;
    });

    socket.on("disconnect", (reason) => {
      console.info("[Socket.IO Disconnect]", {
        socketId: socket.id,
        sessionId: joinedSessionId,
        userId: socket.user.userId,
        role: socket.user.role,
        reason,
      });

      cleanupMembership(joinedSessionId);
      joinedSessionId = null;
    });
  });

  return io;
}