// server/src/server.ts
import mongoose from "mongoose";
import app from "./app.js";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { startBookingStatusCron } from "./jobs/bookingStatus.cron.js";

async function startServer(): Promise<void> {
  try {
    await connectDB();
    startBookingStatusCron();

    const server = app.listen(env.port, () => {
      console.log(`Server listening on http://localhost:${env.port}`);
    });

    const shutdown = async (signal: string) => {
      console.log(`Received ${signal}, shutting down gracefully...`);
      server.close(async () => {
        await mongoose.connection.close();
        process.exit(0);
      });
    };

    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));
  } catch (err) {
    console.error("Failed to start server:", err);
    process.exit(1);
  }
}

void startServer();