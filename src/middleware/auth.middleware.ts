// server/src/middleware/auth.middleware.ts
import type { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { verifyAccessToken, type AppRole } from "../utils/jwt.js";
import type { AuthRequest, AuthenticatedUser } from "../types/auth.types.js";

function getUsersCollection() {
  if (!mongoose.connection.db) {
    throw new Error("Database not connected");
  }
  return mongoose.connection.db.collection("user");
}

export async function verifyToken(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<Response | void> {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;

  try {
    const token = bearerToken || cookies?.access_token;

    if (!token) {
      return res.status(401).json({ message: "Unauthorized: missing token" });
    }

    const decoded = verifyAccessToken(token);
    const userId = decoded.sub;

    const users = getUsersCollection();
    const orConditions: Record<string, unknown>[] = [{ id: userId }];

    if (mongoose.Types.ObjectId.isValid(userId)) {
      orConditions.push({ _id: new mongoose.Types.ObjectId(userId) });
    }
    if (decoded.email) {
      orConditions.push({ email: decoded.email });
    }

    const user = await users.findOne(
      { $or: orConditions },
      { projection: { password: 0, passwordHash: 0 } }
    );

    if (!user) {
      return res.status(401).json({ message: "Unauthorized: user not found" });
    }

    const normalizedRole = (
      (user.role as string) ||
      decoded.role ||
      "customer"
    ).toLowerCase() as AppRole;

    req.user = {
      id: user._id.toString(),
      authId: typeof user.id === "string" ? user.id : user._id.toString(),
      name: typeof user.name === "string" ? user.name : undefined,
      email: String(user.email || decoded.email),
      role: normalizedRole,
      raw: user,
    };

    return next();
  } catch (err) {
    const errorName = err instanceof Error ? err.name : "UnknownError";
    const errorMessage = err instanceof Error ? err.message : String(err);

    console.error("[TEMP AUTH DEBUG] verifyToken failed:", {
      path: req.originalUrl,
      hasBearer: Boolean(bearerToken),
      hasCookieToken: Boolean(cookies?.access_token),
      errorName,
      errorMessage,
    });

    return res.status(401).json({
      message: "Invalid or expired token",
      // Remove debug fields once fixed:
      debugError: `${errorName}: ${errorMessage}`,
    });
  }
}

export function requireAuthUser(req: Request): AuthenticatedUser {
  const authReq = req as AuthRequest;
  if (!authReq.user) {
    const err = new Error("Unauthorized") as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
  return authReq.user;
}