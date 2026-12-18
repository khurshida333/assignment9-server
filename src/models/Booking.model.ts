import mongoose, { Schema, type Document, type Model } from "mongoose";

export type PaymentStatus = "unpaid" | "paid" | "refunded";
export type BookingStatus = "pending" | "confirmed" | "completed" | "cancelled";

export interface IBooking extends Document {
  renterId: string;
  renterName: string;
  renterEmail: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  equipmentId: mongoose.Types.ObjectId;
  equipmentName: string;
  startDate: Date;
  endDate: Date;
  quantity: number;
  contactNumber: string;
  deliveryAddress: string;
  notes?: string;
  totalAmount: number;
  platformFee: number;
  ownerPayout: number;
  paymentStatus: PaymentStatus;
  bookingStatus: BookingStatus;
  stripeSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const bookingSchema = new Schema<IBooking>(
  {
    renterId: { type: String, required: true, index: true },
    renterName: { type: String, required: true, trim: true },
    renterEmail: { type: String, required: true, trim: true },
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, required: true, trim: true },
    ownerEmail: { type: String, required: true, trim: true },
    equipmentId: {
      type: Schema.Types.ObjectId,
      ref: "Equipment",
      required: true,
      index: true,
    },
    equipmentName: { type: String, required: true, trim: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    quantity: { type: Number, required: true, min: 1 },
    contactNumber: { type: String, required: true, trim: true },
    deliveryAddress: { type: String, required: true, trim: true },
    notes: { type: String, trim: true, default: "" },
    totalAmount: { type: Number, required: true, min: 0 },
    platformFee: { type: Number, default: 0 },
    ownerPayout: { type: Number, default: 0 },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "refunded"],
      default: "unpaid",
      index: true,
    },
    bookingStatus: {
      type: String,
      enum: ["pending", "confirmed", "completed", "cancelled"],
      default: "pending",
      index: true,
    },
    stripeSessionId: { type: String, trim: true },
  },
  { timestamps: true }
);

export const Booking: Model<IBooking> =
  mongoose.models.Booking || mongoose.model<IBooking>("Booking", bookingSchema);
