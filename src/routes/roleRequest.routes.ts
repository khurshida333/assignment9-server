//server/src/routes/roleRequest.routes.ts
import { Router } from "express";
import {
  createRoleRequest,
  getAllRoleRequests,
  getMyRoleRequest,
  reviewRoleRequest,
  updateMyRoleRequest,
} from "../controllers/roleRequest.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";
import { verifyAdmin } from "../middleware/rbac.middleware.js";

const router = Router();

router.post("/", verifyToken, createRoleRequest);
router.get("/me", verifyToken, getMyRoleRequest);
router.patch("/me/:id", verifyToken, updateMyRoleRequest);

router.get("/", verifyToken, verifyAdmin, getAllRoleRequests);
router.patch("/:id/review", verifyToken, verifyAdmin, reviewRoleRequest);

export default router;