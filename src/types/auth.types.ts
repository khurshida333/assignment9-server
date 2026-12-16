// server/src/types/auth.types.ts
import type { Request } from "express";
import type { Document } from "mongodb";
import type { AppRole } from "../utils/jwt.js";

export interface AuthenticatedUser {
  id: string;
  authId: string;
  name?: string;
  email: string;
  role: AppRole;
  raw?: Document;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}
