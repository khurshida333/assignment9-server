// server/src/controllers/booking.controller.ts
// server/src/controllers/booking.controller.ts
import type { Response, NextFunction } from "express";
import mongoose from "mongoose";
import Stripe from "stripe";
import { env } from "../config/env.js";
import { Equipment, type RentalType } from "../models/Equipment.model.js";
import { Booking } from "../models/Booking.model.js";
import { Payment } from "../models/Payment.model.js";
import type { AuthRequest } from "../types/auth.types.js";

const PLATFORM_FEE_RATE = 0.1; // 10% admin commission, 90% owner payout

let stripeClient: Stripe | null = null;

/**
 * Lazily creates the Stripe client so the server can boot without a key.
 * Throws an actionable 503 only when a payment endpoint actually needs Stripe.
 */
function getStripe(): Stripe {
  if (!stripeClient) {
    if (!env.stripeSecretKey) {
      const error = new Error(
        "Stripe is not configured: set STRIPE_SECRET_KEY in server/.env and restart the server"
      ) as Error & { statusCode?: number };
      error.statusCode = 503;
      throw error;
    }
    stripeClient = new Stripe(env.stripeSecretKey);
  }
  return stripeClient;
}

function calculateRentalUnits(startDate: Date, endDate: Date, rentalType: RentalType): number {
  const diffMs = Math.max(0, endDate.getTime() - startDate.getTime());
  const diffDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

  if (rentalType === "Weekly") {
    return Math.max(1, Math.ceil(diffDays / 7));
  }
  if (rentalType === "Monthly") {
    return Math.max(1, Math.ceil(diffDays / 30));
  }
  return diffDays;
}

export async function createCheckoutSession(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const {
      equipmentId,
      startDate,
      endDate,
      quantity,
      contactNumber,
      deliveryAddress,
      notes = "",
    } = req.body as {
      equipmentId?: string;
      startDate?: string;
      endDate?: string;
      quantity?: number;
      contactNumber?: string;
      deliveryAddress?: string;
      notes?: string;
    };

    if (
      !equipmentId ||
      !mongoose.Types.ObjectId.isValid(equipmentId) ||
      !startDate ||
      !endDate ||
      !contactNumber?.trim() ||
      !deliveryAddress?.trim()
    ) {
      return res.status(400).json({ message: "Missing or invalid booking details" });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: "Rental end date must be after start date" });
    }

    const qty = Math.max(1, Math.floor(Number(quantity) || 1));
    const equipment = await Equipment.findById(equipmentId);

    if (!equipment || equipment.status !== "approved") {
      return res.status(404).json({ message: "Approved equipment not found" });
    }

    if (equipment.availableQuantity < qty) {
      return res.status(409).json({
        message: `Only ${equipment.availableQuantity} unit(s) currently available`,
      });
    }

    const units = calculateRentalUnits(start, end, equipment.rentalType);
    const totalAmount = Number((equipment.rentalPrice * units * qty).toFixed(2));
    const platformFee = Number((totalAmount * PLATFORM_FEE_RATE).toFixed(2));
    const ownerPayout = Number((totalAmount - platformFee).toFixed(2));
    const unitAmountCents = Math.max(50, Math.round(totalAmount * 100));

    const renterId = req.user.authId || req.user.id;

    const booking = await Booking.create({
      renterId,
      renterName: req.user.name || "Customer",
      renterEmail: req.user.email,
      ownerId: equipment.ownerId,
      ownerName: equipment.ownerName,
      ownerEmail: equipment.ownerEmail,
      equipmentId: equipment._id,
      equipmentName: equipment.name,
      startDate: start,
      endDate: end,
      quantity: qty,
      contactNumber: contactNumber.trim(),
      deliveryAddress: deliveryAddress.trim(),
      notes: String(notes || "").trim(),
      totalAmount,
      platformFee,
      ownerPayout,
      paymentStatus: "unpaid",
      bookingStatus: "pending",
    });

    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      allowed_payment_method_types: ["card"],
      customer_email: req.user.email,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `${equipment.name} (${units} ${equipment.rentalType} x ${qty})`,
              description: `Rental ${start.toISOString().slice(0, 10)} to ${end
                .toISOString()
                .slice(0, 10)}`,
            },
            unit_amount: unitAmountCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        bookingId: booking._id.toString(),
        equipmentId: equipment._id.toString(),
        quantity: String(qty),
      },
      success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.clientUrl}/equipment/${equipment._id}?checkout=cancelled`,
    });

    booking.stripeSessionId = session.id;
    await booking.save();

    return res.status(200).json({
      checkoutUrl: session.url,
      sessionId: session.id,
      bookingId: booking._id,
      totalAmount,
      units,
    });
  } catch (err) {
    next(err);
  }
}

export async function confirmCheckoutSession(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const { sessionId } = req.body as { sessionId?: string };
    if (!sessionId) {
      return res.status(400).json({ message: "sessionId is required" });
    }

    const checkoutSession = await getStripe().checkout.sessions.retrieve(sessionId);
    if (checkoutSession.payment_status !== "paid") {
      return res.status(402).json({
        message: `Payment not completed (status: ${checkoutSession.payment_status})`,
      });
    }

    const bookingId = checkoutSession.metadata?.bookingId;
    if (!bookingId || !mongoose.Types.ObjectId.isValid(bookingId)) {
      return res.status(400).json({ message: "Invalid booking reference in session" });
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    const existingPayment = await Payment.findOne({ stripeSessionId: checkoutSession.id });
    if (!existingPayment) {
      const paidAmount = Number(
        ((checkoutSession.amount_total ?? booking.totalAmount * 100) / 100).toFixed(2)
      );
      const platformFee =
        typeof booking.platformFee === "number" && booking.platformFee > 0
          ? booking.platformFee
          : Number((paidAmount * PLATFORM_FEE_RATE).toFixed(2));
      const ownerPayout =
        typeof booking.ownerPayout === "number" && booking.ownerPayout > 0
          ? booking.ownerPayout
          : Number((paidAmount - platformFee).toFixed(2));

      await Payment.create({
        bookingId: booking._id,
        renterId: booking.renterId,
        ownerId: booking.ownerId,
        stripeSessionId: checkoutSession.id,
        paymentIntentId:
          typeof checkoutSession.payment_intent === "string"
            ? checkoutSession.payment_intent
            : checkoutSession.payment_intent?.id,
        amount: paidAmount,
        platformFee,
        ownerPayout,
        currency: checkoutSession.currency || "usd",
        status: "paid",
        paidAt: new Date(),
      });
    }

    if (booking.paymentStatus !== "paid") {
      booking.paymentStatus = "paid";
      booking.bookingStatus = "confirmed";
      await booking.save();

      await Equipment.findOneAndUpdate(
        { _id: booking.equipmentId, availableQuantity: { $gte: booking.quantity } },
        { $inc: { availableQuantity: -booking.quantity } }
      );
    }

    return res.status(200).json({
      message: "Payment verified and booking confirmed",
      booking,
    });
  } catch (err) {
    next(err);
  }
}
