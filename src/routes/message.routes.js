import express from "express";
import {
  getConversations,
  getDirectMessages,
  sendDirectMessage,
} from "../controllers/message.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.get("/conversations", getConversations);
router.get("/", getDirectMessages);
router.post("/", sendDirectMessage);

export default router;
