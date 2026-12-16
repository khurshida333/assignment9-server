//server/src/routes/dashboard.routes.ts
import { Router } from "express";
import {
  getAdminAnalytics,
  getAdminEquipment,
  getAllRentals,
  getAllUsers,
  getCustomerRentals,
  getMyProfile,
  getOwnerAnalytics,
  getOwnerEquipment,
  getOwnerRentals,
  updateBookingStatus,
  updateEquipmentApproval,
  updateMyProfile,
  updateUserRole,
} from "../controllers/dashboard.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";
import { verifyAdmin, verifyOwner, verifyRenter } from "../middleware/rbac.middleware.js";

const router = Router();

router.use(verifyToken);

// Shared Profile
router.get("/profile", getMyProfile);
router.patch("/profile", updateMyProfile);

// Customer / Renter
router.get("/customer/rentals", verifyRenter, getCustomerRentals);

// Owner
router.get("/owner/equipment", verifyOwner, getOwnerEquipment);
router.get("/owner/rentals", verifyOwner, getOwnerRentals);
router.get("/owner/analytics", verifyOwner, getOwnerAnalytics);

// Admin
router.get("/admin/users", verifyAdmin, getAllUsers);
router.patch("/admin/users/:userId/role", verifyAdmin, updateUserRole);
router.get("/admin/equipment", verifyAdmin, getAdminEquipment);
router.patch("/admin/equipment/:id/approval", verifyAdmin, updateEquipmentApproval);
router.get("/admin/rentals", verifyAdmin, getAllRentals);
router.patch("/admin/rentals/:id/status", verifyAdmin, updateBookingStatus);
router.get("/admin/analytics", verifyAdmin, getAdminAnalytics);

export default router;