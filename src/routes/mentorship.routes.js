import express from "express";
import {
  acceptMentorship,
  getAssignedStudentDetail,
  getMyMentorships,
  rejectMentorship,
  requestMentorship,
} from "../controllers/mentorship.controller.js";
import { authorize, protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.get("/my", getMyMentorships);
router.post("/request", authorize("STUDENT"), requestMentorship);
router.patch("/:id/accept", authorize("MENTOR"), acceptMentorship);
router.patch("/:id/reject", authorize("MENTOR"), rejectMentorship);
router.get("/students/:studentId", authorize("MENTOR"), getAssignedStudentDetail);

export default router;
