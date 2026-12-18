//server/src/controllers/roleRequest.controller.ts
import type { Response, NextFunction } from "express";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import { RoleRequest, type RoleRequestStatus } from "../models/RoleRequest.model.js";
import type { AuthRequest } from "../types/auth.types.js";

function getUserMatchIds(req: AuthRequest): string[] {
  if (!req.user) return [];
  return Array.from(new Set([req.user.id, req.user.authId].filter(Boolean)));
}

function getSingleParamId(rawId: string | string[] | undefined): string | null {
  return typeof rawId === "string" && rawId.trim().length > 0 ? rawId : null;
}

export async function createRoleRequest(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (req.user.role !== "customer") {
      return res
        .status(400)
        .json({ message: "Only customers can request an upgrade to owner" });
    }

    await connectDB();

    const userIds = getUserMatchIds(req);
    const existingPending = await RoleRequest.findOne({
      userId: { $in: userIds },
      status: "pending",
    }).lean();

    if (existingPending) {
      return res
        .status(409)
        .json({ message: "You already have a pending role request under review" });
    }

    const { businessName, phone, address, equipmentTypes, notes } = req.body;
    if (!businessName || !phone || !address || !equipmentTypes) {
      return res.status(400).json({
        message: "Business name, phone, address, and equipment types are required",
      });
    }

    const created = await RoleRequest.create({
      userId: req.user.authId || req.user.id,
      userName: req.user.name || "Customer",
      userEmail: req.user.email,
      requestedRole: "owner",
      businessName: String(businessName).trim(),
      phone: String(phone).trim(),
      address: String(address).trim(),
      equipmentTypes: String(equipmentTypes).trim(),
      notes: notes ? String(notes).trim() : "",
      status: "pending",
    });

    return res.status(201).json({
      data: created,
      message: "Role switch request submitted for admin review",
    });
  } catch (err) {
    next(err);
  }
}

export async function getMyRoleRequest(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await connectDB();

    const userIds = getUserMatchIds(req);
    const latest = await RoleRequest.findOne({
      userId: { $in: userIds },
    })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({ data: latest ?? null });
  } catch (err) {
    next(err);
  }
}

export async function updateMyRoleRequest(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await connectDB();

    const id = getSingleParamId(req.params.id);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid request ID" });
    }

    const request = await RoleRequest.findById(id);
    if (!request) {
      return res.status(404).json({ message: "Role request not found" });
    }

    const userIds = getUserMatchIds(req);
    if (!userIds.includes(request.userId)) {
      return res.status(403).json({ message: "Forbidden: not your request" });
    }

    if (request.status !== "needs_info") {
      return res.status(400).json({
        message: "Only requests marked as 'needs_info' can be edited and resubmitted",
      });
    }

    const { businessName, phone, address, equipmentTypes, notes } = req.body;
    if (businessName !== undefined) request.businessName = String(businessName).trim();
    if (phone !== undefined) request.phone = String(phone).trim();
    if (address !== undefined) request.address = String(address).trim();
    if (equipmentTypes !== undefined) request.equipmentTypes = String(equipmentTypes).trim();
    if (notes !== undefined) request.notes = String(notes).trim();

    request.status = "pending";
    await request.save();

    return res.status(200).json({
      data: request,
      message: "Updated request resubmitted for admin review",
    });
  } catch (err) {
    next(err);
  }
}

export async function getAllRoleRequests(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    await connectDB();

    const statusParam =
      typeof req.query.status === "string" ? req.query.status.trim() : "";
    const filter: { status?: RoleRequestStatus } = {};

    if (
      statusParam &&
      ["pending", "needs_info", "approved", "rejected"].includes(statusParam)
    ) {
      filter.status = statusParam as RoleRequestStatus;
    }

    const requests = await RoleRequest.find(filter).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ data: requests });
  } catch (err) {
    next(err);
  }
}

export async function reviewRoleRequest(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await connectDB();

    const id = getSingleParamId(req.params.id);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid request ID" });
    }

    const { action, adminNote } = req.body as {
      action?: "approve" | "request_info" | "reject";
      adminNote?: string;
    };

    if (!action || !["approve", "request_info", "reject"].includes(action)) {
      return res.status(400).json({
        message: "Invalid action. Must be 'approve', 'request_info', or 'reject'",
      });
    }

    if (action === "request_info" && (!adminNote || !adminNote.trim())) {
      return res.status(400).json({
        message: "Please provide a note explaining what extra information is needed",
      });
    }

    const request = await RoleRequest.findById(id);
    if (!request) {
      return res.status(404).json({ message: "Role request not found" });
    }

    request.adminNote = adminNote ? String(adminNote).trim() : "";
    request.reviewedBy = req.user.email || req.user.id;
    request.reviewedAt = new Date();

    if (action === "approve") {
      request.status = "approved";

      // Update the user's role in Better Auth's `user` collection directly
      const db = mongoose.connection.db;
      if (db) {
        const userCollection = db.collection("user");
        const orFilters: Array<Record<string, unknown>> = [
          { email: request.userEmail },
          { id: request.userId },
        ];
        if (mongoose.Types.ObjectId.isValid(request.userId)) {
          orFilters.push({ _id: new mongoose.Types.ObjectId(request.userId) });
        }
        await userCollection.updateOne(
          { $or: orFilters },
          { $set: { role: "owner", updatedAt: new Date() } }
        );
      }
    } else if (action === "request_info") {
      request.status = "needs_info";
    } else {
      request.status = "rejected";
    }

    await request.save();

    const messageMap = {
      approve: "Request approved and user role switched to owner",
      request_info: "Requested additional information from customer",
      reject: "Role request rejected",
    };

    return res.status(200).json({
      data: request,
      message: messageMap[action],
    });
  } catch (err) {
    next(err);
  }
}
