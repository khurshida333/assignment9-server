// server/src/routes/favorites.routes.ts
import { Router } from "express";
import {
  addFavorite,
  getFavorites,
  removeFavorite,
} from "../controllers/favorite.controller.js";
import { verifyToken } from "../middleware/auth.middleware.js";
import { verifyRenter } from "../middleware/rbac.middleware.js";

const router = Router();

router.use(verifyToken, verifyRenter);

router.get("/", getFavorites);
router.post("/", addFavorite);
router.delete("/:equipmentId", removeFavorite);

export default router;