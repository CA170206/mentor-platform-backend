import express from "express";
import {
  createCodeSnapshot,
  createSession,
  endSession,
  getMySessions,
  getSessionById,
  joinSession,
} from "../controllers/session.controller.js";
import {
  executeSessionCode,
  getSessionIceServers,
} from "../controllers/execution.controller.js";
import {
  getSessionMessages,
  sendSessionMessage,
} from "../controllers/message.controller.js";
import { authorize, protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.post("/", authorize("MENTOR"), createSession);
router.post("/join", authorize("STUDENT"), joinSession);
router.get("/my", getMySessions);
router.get("/:id", getSessionById);
router.get("/:id/ice-servers", getSessionIceServers);
router.post("/:id/execute", executeSessionCode);
router.patch("/:id/end", authorize("MENTOR"), endSession);
router.get("/:id/messages", getSessionMessages);
router.post("/:id/messages", sendSessionMessage);
router.post("/:id/snapshots", createCodeSnapshot);

export default router;
