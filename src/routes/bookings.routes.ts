// server/src/routes/booking.routes.ts
import { Router } from "express";
import {
  confirmCheckoutSession,
  createCheckoutSession,
} from "../controllers/booking.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";
import { verifyRenter } from "../middleware/rbac.middleware.js";

const router = Router();

router.post("/checkout-session", verifyToken, verifyRenter, createCheckoutSession);
router.post("/confirm-payment", verifyToken, verifyRenter, confirmCheckoutSession);

export default router;