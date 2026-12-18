import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import equipmentRoutes from "./routes/equipment.routes.js";
import favoritesRoutes from "./routes/favorites.routes.js";
import bookingRoutes from "./routes/bookings.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import roleRequestRoutes from "./routes/roleRequest.routes.js";

interface HttpError extends Error {
  statusCode?: number;
  status?: number;
}

const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");

const allowedOrigins = env.clientUrl
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(helmet());

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ message: `CORS origin not allowed: ${origin}` });
  }
  return next();
});

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    service: "equipment-rental-api",
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/equipment", equipmentRoutes);
app.use("/api/favorites", favoritesRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/role-requests", roleRequestRoutes);

app.use((req: Request, res: Response) => {
  res.status(404).json({
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use((err: HttpError, _req: Request, res: Response, _next: NextFunction) => {
  const rawStatus = err.statusCode ?? err.status ?? (err.message === "Not allowed by CORS" ? 403 : 500);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  res.status(status).json({
    message:
      env.nodeEnv === "production" && status === 500
        ? "Internal server error"
        : err.message || "Unexpected error",
  });
});

export default app;