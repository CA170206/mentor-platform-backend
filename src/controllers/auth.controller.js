import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import {
  getActiveMentorshipForStudent,
  safeUserSelect,
} from "../utils/mentorship.js";
import { generateUniquePublicId } from "../utils/publicId.js";

const COOKIE_NAME = "mentor_token";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
};

const createToken = (user) => {
  return jwt.sign(
    {
      userId: user.id,
      role: user.role,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "1d",
    }
  );
};

const setAuthCookie = (res, token) => {
  res.cookie(COOKIE_NAME, token, {
    ...cookieOptions,
    maxAge: 24 * 60 * 60 * 1000,
  });
};

async function attachMentorshipSummary(user) {
  if (user.role === "STUDENT") {
    const activeMentorship = await getActiveMentorshipForStudent(user.id);
    return {
      ...user,
      assignedPartner: activeMentorship?.mentor || null,
      activeMentorship: activeMentorship || null,
    };
  }

  const [activeStudentsCount, pendingRequestsCount] = await Promise.all([
    prisma.mentorship.count({
      where: { mentorId: user.id, status: "ACTIVE" },
    }),
    prisma.connectionRequest.count({
      where: {
        mentorId: user.id,
        status: "PENDING",
        requestedById: { not: user.id },
      },
    }),
  ]);

  return {
    ...user,
    assignedPartner: null,
    activeStudentsCount,
    pendingRequestsCount,
  };
}

// REGISTER (multi-user: supports multiple mentors and multiple students)
export const register = async (req, res) => {
  try {
    const { fullName, email, password, role } = req.body;

    if (!fullName || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Full name, email and password are required.",
      });
    }

    if (
      typeof fullName !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid input types.",
      });
    }

    if (fullName.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: "Full name must contain at least 2 characters.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must contain at least 8 characters.",
      });
    }

    const requestedRole =
      role === undefined || role === null
        ? "STUDENT"
        : String(role).toUpperCase();

    if (requestedRole !== "STUDENT" && requestedRole !== "MENTOR") {
      return res.status(400).json({
        success: false,
        message: "Invalid account role requested.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    let createdUser = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const publicId = await generateUniquePublicId(requestedRole);
      try {
        createdUser = await prisma.user.create({
          data: {
            publicId,
            email: normalizedEmail,
            passwordHash,
            role: requestedRole,
            profile: {
              create: {
                fullName: fullName.trim(),
                headline: requestedRole === "MENTOR" ? "1-on-1 Mentor" : null,
              },
            },
          },
          select: safeUserSelect,
        });
        break;
      } catch (err) {
        const target = Array.isArray(err?.meta?.target)
          ? err.meta.target.join(",")
          : String(err?.meta?.target || "");
        if (err.code === "P2002" && target.includes("publicId") && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    const userWithSummary = await attachMentorshipSummary(createdUser);
    const token = createToken(createdUser);
    setAuthCookie(res, token);

    return res.status(201).json({
      success: true,
      message: "Registration successful.",
      user: userWithSummary,
    });
  } catch (error) {
    console.error("Registration error:", error);

    if (error.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Registration failed.",
    });
  }
};

// LOGIN
export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
    }

    const userRecord = await prisma.user.findUnique({
      where: {
        email: email.trim().toLowerCase(),
      },
      include: {
        profile: true,
      },
    });

    if (!userRecord) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    const passwordMatch = await bcrypt.compare(
      password,
      userRecord.passwordHash
    );

    if (!passwordMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    const safeUser = {
      id: userRecord.id,
      publicId: userRecord.publicId,
      email: userRecord.email,
      role: userRecord.role,
      createdAt: userRecord.createdAt,
      updatedAt: userRecord.updatedAt,
      profile: userRecord.profile,
    };

    const userWithSummary = await attachMentorshipSummary(safeUser);
    const token = createToken(userRecord);
    setAuthCookie(res, token);

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      user: userWithSummary,
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Login failed.",
    });
  }
};

// LOGOUT
export const logout = (req, res) => {
  res.clearCookie(COOKIE_NAME, cookieOptions);

  return res.status(200).json({
    success: true,
    message: "Logged out successfully.",
  });
};

// GET CURRENT USER
export const getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: {
        id: req.user.userId,
      },
      select: safeUserSelect,
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const userWithSummary = await attachMentorshipSummary(user);

    return res.status(200).json({
      success: true,
      user: userWithSummary,
    });
  } catch (error) {
    console.error("Get user error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve user.",
    });
  }
};

// REGISTRATION SLOT STATUS (always open for multi-user mentors and students)
export const getRegistrationStatus = async (req, res) => {
  try {
    const [mentorCount, studentCount] = await Promise.all([
      prisma.user.count({ where: { role: "MENTOR" } }),
      prisma.user.count({ where: { role: "STUDENT" } }),
    ]);

    return res.status(200).json({
      success: true,
      mentorAvailable: true,
      studentAvailable: true,
      mentorCount,
      studentCount,
    });
  } catch (error) {
    console.error("Registration status error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to check registration status.",
    });
  }
};
