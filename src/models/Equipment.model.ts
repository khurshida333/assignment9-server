import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export type RentalType = "Daily" | "Weekly" | "Monthly";
export type EquipmentStatus = "pending" | "approved" | "rejected";

export interface IEquipment {
  name: string;
  description: string;
  category: string;
  location: string;
  rentalPrice: number;
  rentalType: RentalType;
  availableQuantity: number;
  condition: string;
  brand: string;
  model: string;
  image: string;
  terms: string;
  status: EquipmentStatus;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export type EquipmentDocument = HydratedDocument<IEquipment>;

const equipmentSchema = new Schema<IEquipment>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true, index: true },
    location: { type: String, required: true, trim: true, index: true },
    rentalPrice: { type: Number, required: true, min: 0, index: true },
    rentalType: {
      type: String,
      enum: ["Daily", "Weekly", "Monthly"],
      required: true,
      default: "Daily",
    },
    availableQuantity: { type: Number, required: true, min: 0, default: 1, index: true },
    condition: { type: String, required: true, trim: true, default: "Good" },
    brand: { type: String, required: true, trim: true },
    model: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    terms: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, required: true, trim: true },
    ownerEmail: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

equipmentSchema.index({ name: "text", category: "text", location: "text", brand: "text" });

export const Equipment: Model<IEquipment> =
  mongoose.models.Equipment || mongoose.model<IEquipment>("Equipment", equipmentSchema);