// server/src/middleware/rbac.middleware.ts
import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../types/auth.types.js";
import type { AppRole } from "../utils/jwt.js";

function allowRoles(...allowedRoles: AppRole[]) {
  const normalized = allowedRoles.map((r) => r.toLowerCase());

  return (req: AuthRequest, res: Response, next: NextFunction): Response | void => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized: authentication required" });
    }

    const currentRole = (req.user.role || "").toLowerCase();
    if (!normalized.includes(currentRole)) {
      return res.status(403).json({
        message: `Forbidden: requires ${allowedRoles.join(" or ")} role`,
      });
    }

    return next();
  };
}

export const verifyRenter = allowRoles("customer", "renter", "admin");
export const verifyOwner = allowRoles("owner", "admin");
export const verifyAdmin = allowRoles("admin");