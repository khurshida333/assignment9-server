// server/src/controllers/dashboard.controller.ts
import type { Response, NextFunction } from "express";
import mongoose from "mongoose";
import { Equipment } from "../models/Equipment.model.js";
import { Booking } from "../models/Booking.model.js";
import { Payment } from "../models/Payment.model.js";
import type { AuthRequest } from "../types/auth.types.js";

const PLATFORM_FEE_RATE = 0.1; // 10% admin commission, 90% owner payout

function getUsersCollection() {
  if (!mongoose.connection.db) {
    throw new Error("Database not connected");
  }
  return mongoose.connection.db.collection("user");
}

function getUserIds(req: AuthRequest): string[] {
  if (!req.user) return [];
  return Array.from(new Set([req.user.id, req.user.authId].filter(Boolean)));
}

function getSingleParam(raw: string | string[] | undefined): string | null {
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function buildMonthlySeries(
  bookings: Array<{
    createdAt?: Date | string;
    totalAmount?: number;
    ownerPayout?: number;
    platformFee?: number;
    paymentStatus?: string;
  }>,
  mode: "owner" | "admin" = "owner"
) {
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const buckets = new Map<string, { month: string; bookings: number; revenue: number }>();
  const ownerShareRate = 1 - PLATFORM_FEE_RATE;

  for (const b of bookings) {
    const d = b.createdAt ? new Date(b.createdAt) : new Date();
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const label = `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
    const current = buckets.get(key) ?? { month: label, bookings: 0, revenue: 0 };
    current.bookings += 1;

    if (b.paymentStatus === "paid") {
      const amount = Number(b.totalAmount || 0);
      if (mode === "owner") {
        const storedPayout = Number(b.ownerPayout || 0);
        current.revenue += storedPayout > 0 ? storedPayout : amount * ownerShareRate;
      } else {
        const storedFee = Number(b.platformFee || 0);
        current.revenue += storedFee > 0 ? storedFee : amount * PLATFORM_FEE_RATE;
      }
    }

    buckets.set(key, current);
  }

  return Array.from(buckets.values())
    .slice(-6)
    .map((entry) => ({ ...entry, revenue: Number(entry.revenue.toFixed(2)) }));
}

// --- Shared Profile ---
export async function getMyProfile(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    const users = getUsersCollection();
    const user = await users.findOne(
      { email: req.user.email },
      { projection: { password: 0, passwordHash: 0 } }
    );
    return res.status(200).json({ data: user });
  } catch (err) {
    next(err);
  }
}

export async function updateMyProfile(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    const { name, image, phone, address } = req.body as {
      name?: string;
      image?: string;
      phone?: string;
      address?: string;
    };

    const updateDoc: Record<string, unknown> = { updatedAt: new Date() };
    if (name !== undefined && name.trim()) updateDoc.name = name.trim();
    if (image !== undefined) updateDoc.image = image.trim();
    if (phone !== undefined) updateDoc.phone = phone.trim();
    if (address !== undefined) updateDoc.address = address.trim();

    const users = getUsersCollection();
    await users.updateOne({ email: req.user.email }, { $set: updateDoc });
    const updated = await users.findOne(
      { email: req.user.email },
      { projection: { password: 0, passwordHash: 0 } }
    );

    return res.status(200).json({ data: updated, message: "Profile updated successfully" });
  } catch (err) {
    next(err);
  }
}

// --- Customer Routes ---
export async function getCustomerRentals(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const ids = getUserIds(req);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
    const filter = { renterId: { $in: ids } };

    const [items, total] = await Promise.all([
      Booking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Booking.countDocuments(filter),
    ]);

    return res.status(200).json({
      data: items,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  } catch (err) {
    next(err);
  }
}

// --- Owner Routes ---
export async function getOwnerEquipment(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const ids = getUserIds(req);
    const items = await Equipment.find({ ownerId: { $in: ids } }).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function getOwnerRentals(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const ids = getUserIds(req);
    const items = await Booking.find({ ownerId: { $in: ids } }).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function getOwnerAnalytics(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const ids = getUserIds(req);
    const [equipmentList, bookings, payments] = await Promise.all([
      Equipment.find({ ownerId: { $in: ids } }).lean(),
      Booking.find({ ownerId: { $in: ids } }).lean(),
      Payment.find({ ownerId: { $in: ids }, status: "paid" }).lean(),
    ]);

    const completedRentals = bookings.filter((b) => b.bookingStatus === "completed").length;
    const ownerShareRate = 1 - PLATFORM_FEE_RATE;

    // Prefer actual paid Payment records; fall back to paid Bookings if none exist yet
    const paidBookings = bookings.filter((b) => b.paymentStatus === "paid");
    const grossEarnings =
      payments.length > 0
        ? payments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
        : paidBookings.reduce((sum, b) => sum + Number(b.totalAmount || 0), 0);

    const totalEarnings =
      payments.length > 0
        ? payments.reduce((sum, p) => {
            const storedPayout = Number(p.ownerPayout || 0);
            return sum + (storedPayout > 0 ? storedPayout : Number(p.amount || 0) * ownerShareRate);
          }, 0)
        : paidBookings.reduce((sum, b) => {
            const storedPayout = Number(b.ownerPayout || 0);
            return sum + (storedPayout > 0 ? storedPayout : Number(b.totalAmount || 0) * ownerShareRate);
          }, 0);

    const paymentByBookingId = new Map(
      payments.map((p) => [String(p.bookingId), p])
    );

    const seriesSource = bookings.map((b) => {
      const payment = paymentByBookingId.get(String(b._id));
      return {
        createdAt: payment?.paidAt ?? b.createdAt,
        totalAmount: payment ? Number(payment.amount || 0) : Number(b.totalAmount || 0),
        ownerPayout: payment ? Number(payment.ownerPayout || 0) : Number(b.ownerPayout || 0),
        paymentStatus: payment ? "paid" : b.paymentStatus,
      };
    });

    return res.status(200).json({
      data: {
        totalListedEquipment: equipmentList.length,
        approvedEquipment: equipmentList.filter((e) => e.status === "approved").length,
        completedRentals,
        totalBookings: bookings.length,
        grossVolume: Number(grossEarnings.toFixed(2)),
        platformFeeRate: PLATFORM_FEE_RATE,
        totalEarnings: Number(totalEarnings.toFixed(2)),
        monthlySeries: buildMonthlySeries(seriesSource, "owner"),
      },
    });
  } catch (err) {
    next(err);
  }
}

// --- Admin Routes ---
export async function getAllUsers(
  _req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const users = getUsersCollection();
    const list = await users
      .find({}, { projection: { password: 0, passwordHash: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.status(200).json({ data: list });
  } catch (err) {
    next(err);
  }
}

export async function updateUserRole(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const userId = getSingleParam(req.params.userId);
    const { role } = req.body as { role?: string };
    const allowed = ["customer", "owner", "admin"];

    if (!userId) {
      return res.status(400).json({ message: "Invalid user ID" });
    }
    if (!role || !allowed.includes(role.toLowerCase())) {
      return res.status(400).json({ message: "Role must be customer, owner, or admin" });
    }

    const users = getUsersCollection();
    const filter = mongoose.Types.ObjectId.isValid(userId)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(userId) }, { id: userId }] }
      : { id: userId };

    const result = await users.updateOne(filter, {
      $set: { role: role.toLowerCase(), updatedAt: new Date() },
    });

    if (result.matchedCount === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.status(200).json({ message: `User role updated to ${role.toLowerCase()}` });
  } catch (err) {
    next(err);
  }
}

export async function getAdminEquipment(
  _req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const items = await Equipment.find({}).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function updateEquipmentApproval(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const id = getSingleParam(req.params.id);
    const { status } = req.body as { status?: "pending" | "approved" | "rejected" };

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid equipment ID" });
    }
    if (!status || !["pending", "approved", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Invalid status value" });
    }

    const updated = await Equipment.findByIdAndUpdate(
      id,
      { $set: { status } },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(404).json({ message: "Equipment not found" });
    }

    return res.status(200).json({ data: updated, message: `Equipment marked as ${status}` });
  } catch (err) {
    next(err);
  }
}

export async function getAllRentals(
  _req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const items = await Booking.find({}).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function updateBookingStatus(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const id = getSingleParam(req.params.id);
    const { bookingStatus } = req.body as {
      bookingStatus?: "pending" | "confirmed" | "completed" | "cancelled";
    };

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid booking ID" });
    }
    if (!bookingStatus || !["pending", "confirmed", "completed", "cancelled"].includes(bookingStatus)) {
      return res.status(400).json({ message: "Invalid bookingStatus" });
    }

    const booking = await Booking.findByIdAndUpdate(
      id,
      { $set: { bookingStatus } },
      { new: true }
    ).lean();

    if (!booking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    return res.status(200).json({ data: booking, message: `Booking status set to ${bookingStatus}` });
  } catch (err) {
    next(err);
  }
}

export async function getAdminAnalytics(
  _req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  try {
    const users = getUsersCollection();
    const [totalUsers, totalEquipment, pendingApprovals, bookings, payments] = await Promise.all([
      users.countDocuments(),
      Equipment.countDocuments(),
      Equipment.countDocuments({ status: "pending" }),
      Booking.find({}).lean(),
      Payment.find({ status: "paid" }).lean(),
    ]);

    const completedRentals = bookings.filter((b) => b.bookingStatus === "completed").length;
    const grossVolume = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const totalRevenue = payments.reduce((sum, p) => {
      const storedFee = Number(p.platformFee || 0);
      return sum + (storedFee > 0 ? storedFee : Number(p.amount || 0) * PLATFORM_FEE_RATE);
    }, 0);

    return res.status(200).json({
      data: {
        totalUsers,
        totalEquipment,
        totalBookings: bookings.length,
        pendingApprovals,
        completedRentals,
        grossVolume: Number(grossVolume.toFixed(2)),
        platformFeeRate: PLATFORM_FEE_RATE,
        totalRevenue: Number(totalRevenue.toFixed(2)),
        monthlySeries: buildMonthlySeries(bookings, "admin"),
      },
    });
  } catch (err) {
    next(err);
  }
}
