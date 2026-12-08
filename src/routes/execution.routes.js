import express from "express";
import { getSupportedLanguages } from "../controllers/execution.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);
router.get("/languages", getSupportedLanguages);

export default router;
