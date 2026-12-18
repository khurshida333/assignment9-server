import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IPayment extends Document {
  bookingId: mongoose.Types.ObjectId;
  renterId: string;
  ownerId: string;
  stripeSessionId: string;
  paymentIntentId?: string;
  amount: number;
  platformFee: number;
  ownerPayout: number;
  currency: string;
  status: "paid" | "failed" | "refunded";
  paidAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    bookingId: {
      type: Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
      index: true,
    },
    renterId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    stripeSessionId: { type: String, required: true, unique: true, trim: true },
    paymentIntentId: { type: String, trim: true },
    amount: { type: Number, required: true, min: 0 },
    platformFee: { type: Number, default: 0 },
    ownerPayout: { type: Number, default: 0 },
    currency: { type: String, required: true, default: "usd", lowercase: true },
    status: {
      type: String,
      enum: ["paid", "failed", "refunded"],
      required: true,
      default: "paid",
    },
    paidAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

export const Payment: Model<IPayment> =
  mongoose.models.Payment || mongoose.model<IPayment>("Payment", paymentSchema);
