// server/src/config/db.ts
import mongoose from "mongoose";
import { env } from "./env.js";

const globalForMongoose = globalThis as typeof globalThis & {
  _mongoosePromise?: Promise<typeof mongoose>;
  _mongooseListenerAttached?: boolean;
};

export async function connectDB(): Promise<void> {
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    return;
  }

  if (!globalForMongoose._mongooseListenerAttached) {
    mongoose.connection.on("disconnected", () => {
      console.warn("MongoDB disconnected");
    });
    globalForMongoose._mongooseListenerAttached = true;
  }

  if (!globalForMongoose._mongoosePromise) {
    globalForMongoose._mongoosePromise = mongoose
      .connect(env.mongodbUri, {
        dbName: "equipment-rental-platform-db",
        serverSelectionTimeoutMS: 10000,
      })
      .catch((err) => {
        globalForMongoose._mongoosePromise = undefined;
        throw err;
      });
  }

  await globalForMongoose._mongoosePromise;
  console.log("MongoDB connected");
}