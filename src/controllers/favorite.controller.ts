// server/src/controllers/favorites.controller.ts
import type { Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Favorite } from "../models/Favorite.model.js";
import { Equipment } from "../models/Equipment.model.js";
import type { AuthRequest } from "../types/auth.types.js";

function getPrimaryUserId(req: AuthRequest): string {
  return req.user?.authId || req.user?.id || "";
}

function getSingleParamId(rawId: string | string[] | undefined): string | null {
  return typeof rawId === "string" && rawId.trim().length > 0 ? rawId : null;
}

export async function getFavorites(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const userId = getPrimaryUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const favorites = await Favorite.find({ userId })
      .sort({ createdAt: -1 })
      .populate("equipmentId")
      .lean();

    return res.status(200).json({ data: favorites });
  } catch (err) {
    next(err);
  }
}

export async function addFavorite(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const userId = getPrimaryUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { equipmentId } = req.body as { equipmentId?: string };

    if (!equipmentId || !mongoose.Types.ObjectId.isValid(equipmentId)) {
      return res.status(400).json({ message: "Valid equipmentId is required" });
    }

    const exists = await Equipment.exists({ _id: equipmentId });
    if (!exists) {
      return res.status(404).json({ message: "Equipment not found" });
    }

    const objectId = new mongoose.Types.ObjectId(equipmentId);
    const fav = await Favorite.findOneAndUpdate(
      { userId, equipmentId: objectId },
      { $setOnInsert: { userId, equipmentId: objectId } },
      { upsert: true, new: true }
    );

    return res.status(201).json({ data: fav, message: "Added to favorites" });
  } catch (err) {
    next(err);
  }
}

export async function removeFavorite(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const userId = getPrimaryUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const equipmentId = getSingleParamId(req.params.equipmentId);
    if (!equipmentId || !mongoose.Types.ObjectId.isValid(equipmentId)) {
      return res.status(400).json({ message: "Invalid equipmentId" });
    }

    const deleted = await Favorite.findOneAndDelete({
      userId,
      equipmentId: new mongoose.Types.ObjectId(equipmentId),
    });

    if (!deleted) {
      return res.status(404).json({ message: "Favorite item not found" });
    }

    return res.status(200).json({ message: "Removed from favorites" });
  } catch (err) {
    next(err);
  }
}