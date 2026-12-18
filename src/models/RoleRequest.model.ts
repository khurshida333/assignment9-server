//server/src/models/RoleRequest.model.ts
import mongoose, { Schema, type Model } from "mongoose";

export type RoleRequestStatus = "pending" | "needs_info" | "approved" | "rejected";

export interface RoleRequestRecord {
  userId: string;
  userName: string;
  userEmail: string;
  requestedRole: "owner";
  businessName: string;
  phone: string;
  address: string;
  equipmentTypes: string;
  notes: string;
  status: RoleRequestStatus;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const RoleRequestSchema = new Schema<RoleRequestRecord>(
  {
    userId: { type: String, required: true, index: true },
    userName: { type: String, required: true, trim: true },
    userEmail: { type: String, required: true, trim: true, lowercase: true },
    requestedRole: { type: String, enum: ["owner"], default: "owner", required: true },
    businessName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    equipmentTypes: { type: String, required: true, trim: true },
    notes: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["pending", "needs_info", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    adminNote: { type: String, default: "", trim: true },
    reviewedBy: { type: String, default: undefined },
    reviewedAt: { type: Date, default: undefined },
  },
  { timestamps: true }
);

export const RoleRequest: Model<RoleRequestRecord> =
  (mongoose.models.RoleRequest as Model<RoleRequestRecord> | undefined) ??
  mongoose.model<RoleRequestRecord>("RoleRequest", RoleRequestSchema);
