import express from "express";
import { getMentorById, listMentors } from "../controllers/mentor.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.get("/", listMentors);
router.get("/:id", getMentorById);

export default router;
