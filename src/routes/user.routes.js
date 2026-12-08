import express from "express";
import { lookupUserByPublicId } from "../controllers/user.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);
router.get("/lookup/:publicId", lookupUserByPublicId);

export default router;
