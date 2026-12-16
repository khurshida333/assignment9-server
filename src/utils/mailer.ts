// server/src/utils/mailer.ts
import nodemailer from "nodemailer";
import { env } from "../config/env.js";
import type { IBooking } from "../models/Booking.model.js";

function createTransport() {
  if (!env.smtpHost || !env.smtpUser || !env.smtpPass) {
    return null;
  }
  return nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    auth: {
      user: env.smtpUser,
      pass: env.smtpPass,
    },
  });
}

export async function sendBookingCompletionEmails(booking: Pick<
  IBooking,
  | "_id"
  | "equipmentName"
  | "renterName"
  | "renterEmail"
  | "ownerName"
  | "ownerEmail"
  | "startDate"
  | "endDate"
  | "totalAmount"
>): Promise<void> {
  const transporter = createTransport();
  if (!transporter) {
    return;
  }

  const period = `${new Date(booking.startDate).toLocaleDateString()} - ${new Date(
    booking.endDate
  ).toLocaleDateString()}`;

  const recipients = [
    {
      to: booking.renterEmail,
      subject: `Rental Completed: ${booking.equipmentName}`,
      text: `Hi ${booking.renterName},\n\nYour rental for "${booking.equipmentName}" (${period}, Total: $${booking.totalAmount}) is now marked as completed.\n\nThank you for using GearGrid!`,
    },
    {
      to: booking.ownerEmail,
      subject: `Equipment Rental Completed: ${booking.equipmentName}`,
      text: `Hi ${booking.ownerName},\n\nThe rental booking from ${booking.renterName} for "${booking.equipmentName}" (${period}, Total: $${booking.totalAmount}) is now marked as completed.`,
    },
  ];

  for (const msg of recipients) {
    if (!msg.to) continue;
    try {
      await transporter.sendMail({
        from: env.mailFrom,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
      });
    } catch (err) {
      console.error(`Failed to send completion email to ${msg.to}:`, err);
    }
  }
}