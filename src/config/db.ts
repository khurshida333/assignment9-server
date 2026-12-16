// server/src/config/db.ts
import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDB(): Promise<void> {
  mongoose.connection.on("disconnected", () => {
    console.warn("MongoDB disconnected");
  });

  await mongoose.connect(env.mongodbUri, {
    dbName: "equipment-rental-platform-db",
    serverSelectionTimeoutMS: 10000,
  });

  console.log("MongoDB connected");
}