// server/src/routes/equipment.routes.ts
import { Router } from "express";
import {
  createEquipment,
  deleteEquipment,
  getAllEquipment,
  getEquipmentById,
  getFeaturedEquipment,
  updateEquipment,
} from "../controllers/equipment.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";
import { verifyAdmin, verifyOwner } from "../middleware/rbac.middleware.js";
import type { AuthRequest } from "../types/auth.types.js";

const router = Router();

router.get("/featured", getFeaturedEquipment);
router.get("/", getAllEquipment);
router.get("/:id", verifyToken, getEquipmentById);

router.post("/", verifyToken, verifyOwner, createEquipment);

router.patch("/:id", verifyToken, (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.user?.role === "admin") {
    return verifyAdmin(authReq, res, () => updateEquipment(authReq, res, next));
  }
  return verifyOwner(authReq, res, () => updateEquipment(authReq, res, next));
});

router.delete("/:id", verifyToken, (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.user?.role === "admin") {
    return verifyAdmin(authReq, res, () => deleteEquipment(authReq, res, next));
  }
  return verifyOwner(authReq, res, () => deleteEquipment(authReq, res, next));
});

export default router;