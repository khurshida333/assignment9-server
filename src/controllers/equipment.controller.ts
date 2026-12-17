// server/src/controllers/equipment.controller.ts
import type { Response, NextFunction } from "express";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import { Equipment, type RentalType } from "../models/Equipment.model.js";
import type { AuthRequest } from "../types/auth.types.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Express can deliver repeated query params as arrays. Coerce any non-string
 * value to a safe string so string methods (.trim(), .toLowerCase()) never throw.
 */
function getQueryString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const firstString = value.find((item): item is string => typeof item === "string");
    return firstString ?? fallback;
  }
  return fallback;
}

function getUserMatchIds(req: AuthRequest): string[] {
  if (!req.user) return [];
  return Array.from(new Set([req.user.id, req.user.authId].filter(Boolean)));
}

function getSingleParamId(rawId: string | string[] | undefined): string | null {
  return typeof rawId === "string" && rawId.trim().length > 0 ? rawId : null;
}

export async function getFeaturedEquipment(
  _req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await connectDB();
    const items = await Equipment.find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(6)
      .lean();

    res.status(200).json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function getAllEquipment(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await connectDB();
    const query = req.query as Record<string, unknown>;
    const search = getQueryString(query.search);
    const category = getQueryString(query.category);
    const location = getQueryString(query.location);
    const rentalType = getQueryString(query.rentalType);
    const minPrice = getQueryString(query.minPrice);
    const maxPrice = getQueryString(query.maxPrice);
    const available = getQueryString(query.available);
    const sort = getQueryString(query.sort, "newest");
    const page = getQueryString(query.page, "1");
    const limit = getQueryString(query.limit, "9");

    const filter: Record<string, unknown> = { status: "approved" };

    if (search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [
        { name: regex },
        { category: regex },
        { location: regex },
        { brand: regex },
      ];
    }

    if (category.trim() && category.toLowerCase() !== "all") {
      filter.category = new RegExp(`^${escapeRegex(category.trim())}$`, "i");
    }

    if (location.trim()) {
      filter.location = new RegExp(escapeRegex(location.trim()), "i");
    }

    if (rentalType && ["Daily", "Weekly", "Monthly"].includes(rentalType)) {
      filter.rentalType = rentalType as RentalType;
    }

    if (minPrice !== "" || maxPrice !== "") {
      const priceFilter: Record<string, number> = {};
      if (minPrice !== "" && !Number.isNaN(Number(minPrice))) {
        priceFilter.$gte = Number(minPrice);
      }
      if (maxPrice !== "" && !Number.isNaN(Number(maxPrice))) {
        priceFilter.$lte = Number(maxPrice);
      }
      if (Object.keys(priceFilter).length > 0) {
        filter.rentalPrice = priceFilter;
      }
    }

    if (available === "true" || available === "available") {
      filter.availableQuantity = { $gt: 0 };
    } else if (available === "unavailable" || available === "false") {
      filter.availableQuantity = { $lte: 0 };
    }

    let sortSpec: Record<string, 1 | -1> = { createdAt: -1 };
    if (sort === "price_asc") sortSpec = { rentalPrice: 1, createdAt: -1 };
    if (sort === "price_desc") sortSpec = { rentalPrice: -1, createdAt: -1 };
    if (sort === "newest") sortSpec = { createdAt: -1 };

    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 9));
    const skip = (pageNum - 1) * limitNum;

    const [items, total] = await Promise.all([
      Equipment.find(filter).sort(sortSpec).skip(skip).limit(limitNum).lean(),
      Equipment.countDocuments(filter),
    ]);

    res.status(200).json({
      data: items,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getEquipmentById(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    await connectDB();
    const id = getSingleParamId(req.params.id);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid equipment ID" });
    }

    const item = await Equipment.findById(id).lean();
    if (!item) {
      return res.status(404).json({ message: "Equipment not found" });
    }

    const userIds = getUserMatchIds(req);
    const isOwner = userIds.includes(item.ownerId);
    const isAdmin = req.user?.role === "admin";

    if (item.status !== "approved" && !isOwner && !isAdmin) {
      return res.status(403).json({ message: "Equipment is not publicly available" });
    }

    return res.status(200).json({ data: item });
  } catch (err) {
    next(err);
  }
}

export async function createEquipment(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await connectDB();

    const {
      name,
      description,
      category,
      location,
      rentalPrice,
      rentalType,
      availableQuantity,
      condition,
      brand,
      model,
      image,
      terms,
    } = req.body;

    if (
      !name ||
      !description ||
      !category ||
      !location ||
      rentalPrice === undefined ||
      !brand ||
      !model ||
      !image ||
      !terms
    ) {
      return res.status(400).json({ message: "Missing required equipment fields" });
    }

    const created = await Equipment.create({
      name: String(name).trim(),
      description: String(description).trim(),
      category: String(category).trim(),
      location: String(location).trim(),
      rentalPrice: Number(rentalPrice),
      rentalType: (["Daily", "Weekly", "Monthly"].includes(rentalType)
        ? rentalType
        : "Daily") as RentalType,
      availableQuantity: Math.max(0, Number(availableQuantity ?? 1)),
      condition: String(condition || "Good").trim(),
      brand: String(brand).trim(),
      model: String(model).trim(),
      image: String(image).trim(),
      terms: String(terms).trim(),
      status: "pending",
      ownerId: req.user.authId || req.user.id,
      ownerName: req.user.name || "Equipment Owner",
      ownerEmail: req.user.email,
    });

    return res.status(201).json({ data: created, message: "Equipment submitted for approval" });
  } catch (err) {
    next(err);
  }
}

export async function updateEquipment(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    await connectDB();
    const id = getSingleParamId(req.params.id);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid equipment ID" });
    }

    const item = await Equipment.findById(id);
    if (!item) {
      return res.status(404).json({ message: "Equipment not found" });
    }

    const userIds = getUserMatchIds(req);
    const isOwner = userIds.includes(item.ownerId);
    const isAdmin = req.user?.role === "admin";

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: "Forbidden: not owner or admin" });
    }

    const editableFields = [
      "name",
      "description",
      "category",
      "location",
      "rentalPrice",
      "rentalType",
      "availableQuantity",
      "condition",
      "brand",
      "model",
      "image",
      "terms",
    ] as const;

    for (const field of editableFields) {
      if (req.body[field] !== undefined) {
        (item as unknown as Record<string, unknown>)[field] = req.body[field];
      }
    }

    if (isAdmin && req.body.status && ["pending", "approved", "rejected"].includes(req.body.status)) {
      item.status = req.body.status;
    } else if (isOwner && !isAdmin) {
      item.status = "pending";
    }

    await item.save();
    return res.status(200).json({ data: item, message: "Equipment updated" });
  } catch (err) {
    next(err);
  }
}

export async function deleteEquipment(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    await connectDB();
    const id = getSingleParamId(req.params.id);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid equipment ID" });
    }

    const item = await Equipment.findById(id);
    if (!item) {
      return res.status(404).json({ message: "Equipment not found" });
    }

    const userIds = getUserMatchIds(req);
    const isOwner = userIds.includes(item.ownerId);
    const isAdmin = req.user?.role === "admin";

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: "Forbidden: not owner or admin" });
    }

    await item.deleteOne();
    return res.status(200).json({ message: "Equipment deleted" });
  } catch (err) {
    next(err);
  }
}