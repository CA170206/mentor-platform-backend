import express from "express";
import {
  acceptConnectionRequest,
  cancelConnectionRequest,
  getMyConnections,
  getReceivedConnections,
  getSentConnections,
  rejectConnectionRequest,
  sendConnectionRequest,
} from "../controllers/connection.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.get("/my", getMyConnections);
router.get("/received", getReceivedConnections);
router.get("/sent", getSentConnections);
router.post("/request", sendConnectionRequest);
router.patch("/:id/accept", acceptConnectionRequest);
router.patch("/:id/reject", rejectConnectionRequest);
router.patch("/:id/cancel", cancelConnectionRequest);

export default router;
