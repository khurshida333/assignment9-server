// server/src/jobs/bookingStatus.cron.ts
import cron from "node-cron";
import { Booking } from "../models/Booking.model.js";
import { sendBookingCompletionEmails } from "../utils/mailer.js";

let isRunning = false;

export async function processElapsedBookings(): Promise<void> {
  if (isRunning) return;
  isRunning = true;

  try {
    const now = new Date();
    const expiredBookings = await Booking.find({
      bookingStatus: "confirmed",
      endDate: { $lt: now },
    });

    for (const booking of expiredBookings) {
      booking.bookingStatus = "completed";
      await booking.save();
      await sendBookingCompletionEmails(booking);
    }
  } catch (err) {
    console.error("Error in booking completion cron job:", err);
  } finally {
    isRunning = false;
  }
}

export function startBookingStatusCron(): void {
  // Run once on startup, then every hour
  void processElapsedBookings();
  cron.schedule("0 * * * *", () => {
    void processElapsedBookings();
  });
}