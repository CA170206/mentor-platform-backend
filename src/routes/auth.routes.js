import express from "express";

import {
  register,
  login,
  logout,
  getMe,
  getRegistrationStatus,
  issueSocketToken,
} from "../controllers/auth.controller.js";

import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.get("/status", getRegistrationStatus);
router.post("/register", register);
router.post("/login", login);
router.post("/logout", logout);
router.get("/me", protect, getMe);
router.get("/socket-token", protect, issueSocketToken);

export default router;
