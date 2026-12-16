// server/src/utils/jwt.ts
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";

export type AppRole = "customer" | "renter" | "owner" | "admin";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: AppRole;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  const options: SignOptions = {
    expiresIn: env.jwtExpiresIn as SignOptions["expiresIn"],
  };
  return jwt.sign(payload, env.jwtSecret, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.jwtSecret);
  if (typeof decoded === "string" || !decoded.sub) {
    throw new Error("Invalid token payload");
  }
  return decoded as AccessTokenPayload;
}