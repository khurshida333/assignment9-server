# GearGrid — Equipment Rental Platform API (Server)

Express 5 + TypeScript + MongoDB (Mongoose) REST API for **GearGrid**, an equipment rental platform. The server handles equipment listings and approval, favorites, Stripe Checkout bookings, role-upgrade requests, and customer/owner/admin dashboards/analytics.

> All statements below reflect the current code in `server/src`. Values shown as `<placeholder>` must be supplied by you.

---

## 1. Overview & Architecture

- **Runtime & language**: Node.js (`>=20`), TypeScript compiled with `tsc` (`target: ES2022`, `module/moduleResolution: NodeNext`, strict mode) to `dist/`. The package is ESM (`"type": "module"`), so relative imports use `.js` extensions.
- **Entry points**:
  - `src/app.ts` builds and exports the Express `app` (no `listen()`), which makes it reusable for serverless handlers.
  - `src/server.ts` connects to MongoDB, starts the booking-status cron job, calls `app.listen(env.port)`, and handles `SIGTERM`/`SIGINT` with graceful HTTP server close + `mongoose.connection.close()`.
- **Express setup (`src/app.ts`)**:
  - `app.set("trust proxy", 1)` and `app.disable("x-powered-by")`.
  - **Security/CORS**:
    - `helmet()` for security headers.
    - A custom origin guard rejects requests whose `Origin` header is not in the allow-list (when an allow-list exists) with `403 { message: "CORS origin not allowed: <origin>" }`.
    - The `cors` middleware allows origins parsed from `CLIENT_URL` (comma-separated, trimmed, blanks removed), always permits requests with no `Origin`, enables `credentials: true`, methods `GET, POST, PUT, PATCH, DELETE, OPTIONS`, and allowed headers `Content-Type, Authorization`.
  - **Body parsing**: `express.json({ limit: "1mb" })`.
  - **Mounted routers**: `/api/equipment`, `/api/favorites`, `/api/bookings`, `/api/dashboard`, `/api/role-requests`, plus an inline `GET /api/health`.
  - **404 & error handling (inline)**: unmatched routes return `404 { message: "Route not found: <METHOD> <originalUrl>" }`. The inline error handler uses `err.statusCode ?? err.status ?? 500` (maps the CORS `"Not allowed by CORS"` error to `403`), validates the status is 400–599, and masks message to `"Internal server error"` for 500s when `NODE_ENV === "production"`.
  - Note: `src/middleware/error.middleware.ts` defines an `AppError` class and `asyncHandler`/`notFoundHandler`/`errorHandler`, but it is **not wired into `app.ts`**.
- **MongoDB / Mongoose (`src/config/db.ts`)**:
  - `connectDB()` returns early if already connected (`readyState === 1` and `db` exists).
  - Attaches a single `"disconnected"` listener (guarded on `globalThis`).
  - Caches the in-flight `mongoose.connect()` promise on `globalThis` so concurrent callers (e.g., cold-start serverless requests) share one connection; clears the cache on failure.
  - Connects with `env.mongodbUri`, hard-coded **`dbName: "equipment-rental-platform-db"`**, and `serverSelectionTimeoutMS: 10000`.
- **Better Auth user collection integration**:
  - Authentication (signup/login/session) is not implemented in this server; the better-auth `mongodbAdapter` user collection is the singular **`user`** collection in the same database.
  - Protected routes use `verifyToken` (`src/middleware/auth.middleware.ts`), which verifies a JWT signed with `JWT_SECRET` and then queries the Better Auth `user` collection directly via the native driver (`mongoose.connection.db.collection("user")`), matching `{ id: sub } OR { _id: ObjectId(sub) } (if valid) OR { email: decoded.email }`, excluding `password`/`passwordHash`. The role is read from the database user (falling back to token role, then `"customer"`), so role changes take effect even for previously issued tokens.
  - `req.user` is populated as `{ id, authId, name?, email, role, raw }`; `authId` is Better Auth's string `id` field (when present) and is used as the canonical user identifier when creating records.
  - `src/models/User.model.ts` mirrors the same `user` collection as a Mongoose model but is **not imported anywhere** in the current server code.
  - Tokens are expected from the client (the companion Next.js client mints them with the same `JWT_SECRET`); the server's own `signAccessToken` helper is unused.
- **Deployment target**:
  - `problems-solve` (repository notes) documents fixing `401 "Invalid or expired token"` caused by unconnected MongoDB on **Vercel serverless functions** during cold starts; the cached connect + `await connectDB()` in `verifyToken` were added for that environment.
  - No `vercel.json`, serverless entrypoint, Dockerfile, or other platform config exists in `server/`. Locally/standalone the service runs via `npm start`/`npm run dev` on `PORT` (default `5000`).

---

## 2. Folder Structure

```
server/
├── package.json
├── package-lock.json
├── tsconfig.json
├── .gitignore                 # ignores .env, .env.* (except .env.example), node_modules/, dist/
├── .env                       # local only (git-ignored)
└── src/
    ├── server.ts              # connect DB → start cron → listen → graceful shutdown
    ├── app.ts                 # Express app, helmet, CORS, JSON parser, health, routes, errors
    ├── config/
    │   ├── env.ts             # required-var validation + typed env object
    │   └── db.ts              # cached Mongoose connection (dbName hard-coded)
    ├── models/
    │   ├── Equipment.model.ts
    │   ├── Booking.model.ts
    │   ├── Payment.model.ts
    │   ├── RoleRequest.model.ts
    │   ├── Favorite.model.ts
    │   └── User.model.ts      # reference schema for Better Auth "user" collection (unused)
    ├── controllers/
    │   ├── equipment.controller.ts
    │   ├── favorite.controller.ts
    │   ├── booking.controller.ts
    │   ├── dashboard.controller.ts
    │   └── roleRequest.controller.ts
    ├── routes/
    │   ├── equipment.routes.ts
    │   ├── favorites.routes.ts
    │   ├── bookings.routes.ts
    │   ├── dashboard.routes.ts
    │   └── roleRequest.routes.ts
    ├── middleware/
    │   ├── auth.middleware.ts      # verifyToken, requireAuthUser
    │   ├── rbac.middleware.ts      # allowRoles → verifyRenter, verifyOwner, verifyAdmin
    │   └── error.middleware.ts     # AppError, asyncHandler, notFoundHandler, errorHandler (not mounted)
    ├── types/
    │   └── auth.types.ts           # AuthenticatedUser, AuthRequest
    ├── utils/
    │   ├── jwt.ts                  # AppRole, signAccessToken (unused), verifyAccessToken
    │   └── mailer.ts               # nodemailer booking-completion emails
    └── jobs/
        └── bookingStatus.cron.ts   # hourly confirmed → completed job
```

---

## 3. API Endpoints & RBAC

### Auth / RBAC middleware

- **`verifyToken`** (`src/middleware/auth.middleware.ts`): requires `Authorization: Bearer <token>` (or `req.cookies?.access_token`, though no cookie parser is installed). Validates the JWT with `JWT_SECRET`, loads the user from the `user` collection, normalizes role to lowercase, and sets `req.user`. Returns `401 { message: "Unauthorized: missing token" | "Unauthorized: user not found" | "Invalid or expired token" }`.
- **`verifyRenter`** (`src/middleware/rbac.middleware.ts`): `allowRoles("customer", "renter", "admin")` → allows **customer, renter, admin** (owner is *not* included).
- **`verifyOwner`**: `allowRoles("owner", "admin")` → allows **owner, admin**.
- **`verifyAdmin`**: `allowRoles("admin")` → allows **admin** only.
- `allowRoles` returns `401` if no user and `403 { message: "Forbidden: requires <roles> role" }` if the role is not allowed.
- `verifyToken` also performs live role lookup in MongoDB, so DB role governs access.

### Routes

Base URL: `/api`. All protected endpoints require a valid **Bearer token** (`verifyToken`).

#### Health

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Liveness probe → `{ status: "ok", service: "equipment-rental-api", timestamp }` |

#### Equipment — mounted at `/api/equipment`

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| GET | `/api/equipment/featured` | Public | Up to 6 most recent `approved` equipment (`{ data }`) |
| GET | `/api/equipment` | Public | Paginated list of `approved` equipment. Query filters: `search` (regex on name/category/location/brand), `category` (exact, case-insensitive, `"all"` ignored), `location` (regex), `rentalType` (`Daily`/`Weekly`/`Monthly`), `minPrice`, `maxPrice`, `available` (`true`/`available` vs `unavailable`/`false`), `sort` (`newest` default, `price_asc`, `price_desc`), `page` (default 1), `limit` (default 9, capped 50). Returns `{ data, pagination: { total, page, limit, totalPages } }` |
| GET | `/api/equipment/:id` | `verifyToken` (any authenticated role) | Equipment by ID. Non-`approved` items return `403` unless requester is the owner (`ownerId` matches user `id`/`authId`) or an `admin`. Returns `{ data }` |
| POST | `/api/equipment` | `verifyToken` + `verifyOwner` (owner/admin) | Create equipment. Required: `name, description, category, location, rentalPrice, brand, model, image, terms`. Optional: `rentalType` (defaults to `Daily` if invalid/absent), `availableQuantity` (default 1, min 0), `condition` (default `"Good"`). Always created with `status: "pending"`; owner identity taken from `req.user`. Returns `201 { data, message: "Equipment submitted for approval" }` |
| PATCH | `/api/equipment/:id` | `verifyToken` + (admin → `verifyAdmin`, else `verifyOwner`) | Update editable fields (`name, description, category, location, rentalPrice, rentalType, availableQuantity, condition, brand, model, image, terms`). Controller enforces requester is owner (`id`/`authId`) or admin. Admin may set `status` to `pending/approved/rejected`; an owner who is not admin has status reset to `pending` after edit. Returns `200 { data, message }` |
| DELETE | `/api/equipment/:id` | `verifyToken` + (admin → `verifyAdmin`, else `verifyOwner`) | Delete equipment; controller enforces owner or admin. Returns `200 { message: "Equipment deleted" }` |

#### Favorites — mounted at `/api/favorites`

All routes use `router.use(verifyToken, verifyRenter)` (customer/renter/admin).

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| GET | `/api/favorites` | `verifyToken` + `verifyRenter` | List current user's favorites sorted by `createdAt` desc, with `equipmentId` populated (the Equipment doc). Returns `{ data }` |
| POST | `/api/favorites` | `verifyToken` + `verifyRenter` | Body `{ equipmentId }`. Validates ObjectId and that equipment exists (`404` otherwise); upserts favorite (unique per `userId`+`equipmentId`). Returns `201 { data, message: "Added to favorites" }` |
| DELETE | `/api/favorites/:equipmentId` | `verifyToken` + `verifyRenter` | Removes user's favorite for equipment. `404` if not found. Returns `200 { message: "Removed from favorites" }` |

`userId` for favorites is `req.user.authId || req.user.id`.

#### Bookings — mounted at `/api/bookings`

All routes require `verifyToken` + `verifyRenter` (customer/renter/admin).

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| POST | `/api/bookings/checkout-session` | `verifyToken` + `verifyRenter` | Body: `equipmentId, startDate, endDate, quantity?, contactNumber, deliveryAddress, notes?`. Validates dates (`end > start`), equipment exists and is `approved`, and `availableQuantity >= quantity`. Creates a `pending`/`unpaid` Booking, creates a Stripe Checkout Session (USD, card only, `mode: "payment"`), stores `stripeSessionId`. Returns `200 { checkoutUrl, sessionId, bookingId, totalAmount, units }`. Returns `503` if `STRIPE_SECRET_KEY` is not configured, `409` if insufficient quantity, `404` if equipment not approved/found, `400` for invalid details |
| POST | `/api/bookings/confirm-payment` | `verifyToken` + `verifyRenter` | Body `{ sessionId }`. Retrieves the Stripe Checkout Session; requires `payment_status === "paid"` (`402` otherwise). Reads `metadata.bookingId`, creates a `Payment` record (idempotent by unique `stripeSessionId`), marks booking `paymentStatus: "paid"` and `bookingStatus: "confirmed"`, and decrements equipment `availableQuantity` by booked `quantity`. Returns `200 { message: "Payment verified and booking confirmed", booking }` |

#### Dashboard — mounted at `/api/dashboard`

Entire router uses `router.use(verifyToken)`.

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| GET | `/api/dashboard/profile` | `verifyToken` (any authenticated) | Current user's document from `user` collection (by email; excludes `password`/`passwordHash`) → `{ data }` |
| PATCH | `/api/dashboard/profile` | `verifyToken` (any authenticated) | Update `name`, `image`, `phone`, `address` on current user document in `user` collection. Returns `200 { data, message: "Profile updated successfully" }` |
| GET | `/api/dashboard/customer/rentals` | `verifyToken` + `verifyRenter` | Paginated bookings where `renterId ∈ [req.user.id, req.user.authId]`. Query `page` (default 1), `limit` (default 10, max 50). Returns `{ data, pagination }` |
| GET | `/api/dashboard/owner/equipment` | `verifyToken` + `verifyOwner` | All equipment owned by current user (`ownerId ∈ [id, authId]`) sorted newest first → `{ data }` |
| GET | `/api/dashboard/owner/rentals` | `verifyToken` + `verifyOwner` | All bookings for current owner sorted newest first → `{ data }` |
| GET | `/api/dashboard/owner/analytics` | `verifyToken` + `verifyOwner` | `{ totalListedEquipment, approvedEquipment, completedRentals, totalBookings, grossVolume, platformFeeRate (0.1), totalEarnings (90% owner payout), monthlySeries }`. Uses paid `Payment` records if any exist, else falls back to paid bookings; `monthlySeries` is the last 6 month buckets of paid amount/payout |
| GET | `/api/dashboard/admin/users` | `verifyToken` + `verifyAdmin` | All users from `user` collection, newest first, excluding password fields → `{ data }` |
| PATCH | `/api/dashboard/admin/users/:userId/role` | `verifyToken` + `verifyAdmin` | Body `{ role }` where role ∈ `customer`, `owner`, `admin` (case-insensitive). Matches user by `_id` (if valid ObjectId) or Better Auth `id`; updates `role` and `updatedAt` in `user` collection. `404` if no match. Returns `200 { message }` |
| GET | `/api/dashboard/admin/equipment` | `verifyToken` + `verifyAdmin` | All equipment (any status), newest first → `{ data }` |
| PATCH | `/api/dashboard/admin/equipment/:id/approval` | `verifyToken` + `verifyAdmin` | Body `{ status }` ∈ `pending`, `approved`, `rejected`. Returns `200 { data, message: "Equipment marked as <status>" }` |
| GET | `/api/dashboard/admin/rentals` | `verifyToken` + `verifyAdmin` | All bookings, newest first → `{ data }` |
| PATCH | `/api/dashboard/admin/rentals/:id/status` | `verifyToken` + `verifyAdmin` | Body `{ bookingStatus }` ∈ `pending`, `confirmed`, `completed`, `cancelled`. Updates status only. Returns `200 { data, message }` |
| GET | `/api/dashboard/admin/analytics` | `verifyToken` + `verifyAdmin` | `{ totalUsers, totalEquipment, totalBookings, pendingApprovals, completedRentals, grossVolume, platformFeeRate (0.1), totalRevenue (10% platform fees from paid Payments), monthlySeries }` |

#### Role Requests — mounted at `/api/role-requests`

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| POST | `/api/role-requests` | `verifyToken` (controller requires `role === "customer"`, else `400`) | Body `{ businessName, phone, address, equipmentTypes, notes? }`. Rejects duplicate `pending` request for the user (`409`). Creates `requestedRole: "owner"`, `status: "pending"`. Returns `201 { data, message: "Role switch request submitted for admin review" }` |
| GET | `/api/role-requests/me` | `verifyToken` | Latest role request for current user (`userId ∈ [id, authId]`) or `{ data: null }` |
| PATCH | `/api/role-requests/me/:id` | `verifyToken` | Edit own request; only allowed when current status is `needs_info` (`400` otherwise), must belong to requester (`403` impossible if user matches `[id, authId]`, `400` invalid id, `404` not found). Updates provided fields and resets `status` to `"pending"`. Returns `200 { data, message }` |
| GET | `/api/role-requests` | `verifyToken` + `verifyAdmin` | List all role requests newest first; optional query `?status=` (`pending`, `needs_info`, `approved`, or `rejected`). Returns `{ data }` |
| PATCH | `/api/role-requests/:id/review` | `verifyToken` + `verifyAdmin` | Body `{ action: "approve" \| "request_info" \| "reject", adminNote? }`. `request_info` requires non-empty `adminNote`. Sets `status` to `approved` / `needs_info` / `rejected`, records `reviewedBy` (admin email or id), `reviewedAt`, `adminNote`. **Approving also updates the user's role to `"owner"` in the Better Auth `user` collection.** Returns `200 { data, message }` |

### Standard error responses

- Inline in `app.ts`: `404` for unknown routes; error handler maps `err.statusCode`/`err.status` and returns `{ message }`.
- Controllers return `{ message }` for errors; success responses generally wrap payloads in `{ data, ... }`.
- Duplicate-key, validation, cast errors, JWT errors, and invalid JSON are handled only by the unwired `error.middleware.ts`; the inline handler in `app.ts` will surface `message` from errors with no explicit `statusCode` as `500`.

---

## 4. Data Models & Business Logic

### Models

#### Equipment (`src/models/Equipment.model.ts`)

| Field | Type / Rules |
|---|---|
| `name`, `description` | String, required, trimmed |
| `category`, `location` | String, required, trimmed, indexed |
| `rentalPrice` | Number, required, min 0, indexed |
| `rentalType` | Enum `"Daily"`, `"Weekly"`, `"Monthly"`, default `"Daily"`, required |
| `availableQuantity` | Number, required, min 0, default 1, indexed |
| `condition` | String, required, default `"Good"` |
| `brand`, `model`, `image`, `terms` | String, required, trimmed |
| `status` | Enum `"pending"`, `"approved"`, `"rejected"`, default `"pending"`, indexed |
| `ownerId` | String, required, indexed (Better Auth user id) |
| `ownerName`, `ownerEmail` | String, required, trimmed |
| timestamps | `createdAt`, `updatedAt` |

Additional index: text index on `{ name, category, location, brand }` (note: API search currently uses case-insensitive regexes, not `$text`).

#### Booking (`src/models/Booking.model.ts`)

| Field | Type / Rules |
|---|---|
| `renterId`, `ownerId` | String, required, indexed |
| `renterName`, `renterEmail`, `ownerName`, `ownerEmail` | String, required, trimmed |
| `equipmentId` | ObjectId ref `Equipment`, required, indexed |
| `equipmentName` | String, required, trimmed |
| `startDate`, `endDate` | Date, required |
| `quantity` | Number, required, min 1 |
| `contactNumber`, `deliveryAddress` | String, required, trimmed |
| `notes` | String, trimmed, default `""` |
| `totalAmount` | Number, required, min 0 |
| `platformFee` | Number, default 0 |
| `ownerPayout` | Number, default 0 |
| `paymentStatus` | Enum `"unpaid"`, `"paid"`, `"refunded"`, default `"unpaid"`, indexed |
| `bookingStatus` | Enum `"pending"`, `"confirmed"`, `"completed"`, `"cancelled"`, default `"pending"`, indexed |
| `stripeSessionId` | String, trimmed (optional) |
| timestamps | `createdAt`, `updatedAt` |

#### Payment (`src/models/Payment.model.ts`)

| Field | Type / Rules |
|---|---|
| `bookingId` | ObjectId ref `Booking`, required, indexed |
| `renterId`, `ownerId` | String, required, indexed |
| `stripeSessionId` | String, required, unique, trimmed |
| `paymentIntentId` | String, trimmed (optional) |
| `amount` | Number, required, min 0 |
| `platformFee` | Number, default 0 |
| `ownerPayout` | Number, default 0 |
| `currency` | String, required, default `"usd"`, lowercase |
| `status` | Enum `"paid"`, `"failed"`, `"refunded"`, required, default `"paid"` |
| `paidAt` | Date, required, default `Date.now` |
| timestamps | `createdAt`, `updatedAt` |

#### RoleRequest (`src/models/RoleRequest.model.ts`)

| Field | Type / Rules |
|---|---|
| `userId` | String, required, indexed |
| `userName`, `userEmail` | String, required, trimmed (`userEmail` lowercased) |
| `requestedRole` | Enum `"owner"` (only), default `"owner"`, required |
| `businessName`, `phone`, `address`, `equipmentTypes` | String, required, trimmed |
| `notes` | String, default `""`, trimmed |
| `status` | Enum `"pending"`, `"needs_info"`, `"approved"`, `"rejected"`, default `"pending"`, indexed |
| `adminNote` | String, default `""`, trimmed |
| `reviewedBy` | String (admin email or id), optional |
| `reviewedAt` | Date, optional |
| timestamps | `createdAt`, `updatedAt` |

#### Favorite (`src/models/Favorite.model.ts`)

| Field | Type / Rules |
|---|---|
| `userId` | String, required, indexed |
| `equipmentId` | ObjectId ref `Equipment`, required, indexed |
| timestamps | `createdAt`, `updatedAt` |

Unique compound index: `{ userId: 1, equipmentId: 1 }`.

#### User reference schema (`src/models/User.model.ts`, unused)

Pins Better Auth's singular collection **`user`**. Fields: `name` (required, 2–80 chars), `email` (required, unique, lowercase, valid pattern), `passwordHash` (required, `select: false`), `photoUrl` (default `null`), `role` (enum `customer`, `owner`, `admin`, default `customer`, indexed). `timestamps: { createdAt: true, updatedAt: false }`, `versionKey: false`, index `{ createdAt: -1 }`. Not imported by server code; Better Auth owns this collection.

### Business rules

#### Pricing & 10% / 90% split (`src/controllers/booking.controller.ts`, `dashboard.controller.ts`)

- Constant `PLATFORM_FEE_RATE = 0.1` (10% admin commission, 90% owner payout).
- Rental units calculation from `startDate`/`endDate`:
  - `diffDays = max(1, ceil((end − start) / 1 day))` with negative intervals clamped to 0 before the max.
  - `Daily`: `units = diffDays`.
  - `Weekly`: `units = max(1, ceil(diffDays / 7))`.
  - `Monthly`: `units = max(1, ceil(diffDays / 30))`.
- `quantity` is clamped to `max(1, floor(Number(quantity) || 1))`.
- `totalAmount = round2(rentalPrice × units × quantity)`.
- `platformFee = round2(totalAmount × 0.1)`.
- `ownerPayout = round2(totalAmount − platformFee)`.
- Both `platformFee` and `ownerPayout` are persisted on the `Booking` at checkout time and copied/recomputed onto the `Payment` at confirmation.

#### Stripe Checkout flow

1. `POST /api/bookings/checkout-session` validates the request, loads approved equipment, checks `availableQuantity`, computes amounts, and creates a `Booking` with `paymentStatus: "unpaid"`, `bookingStatus: "pending"`.
2. Creates a Stripe Checkout Session (`mode: "payment"`, card only, `customer_email`, `currency: "usd"`, single line item with `unit_amount = max(50, round(totalAmount × 100))` cents, `quantity: 1`). Metadata carries `bookingId`, `equipmentId`, `quantity`.
   - `success_url`: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`
   - `cancel_url`: `${CLIENT_URL}/equipment/${equipment._id}?checkout=cancelled`
3. Saves `stripeSessionId` on the booking and returns `{ checkoutUrl, sessionId, bookingId, totalAmount, units }`.
4. Stripe client is created lazily; missing `STRIPE_SECRET_KEY` produces a `503` only when a booking endpoint is called (server still boots).

#### Confirmation flow (`POST /api/bookings/confirm-payment`)

1. Retrieves the Stripe Checkout Session by `sessionId`; rejects with `402` unless `payment_status === "paid"`.
2. Reads `metadata.bookingId` and loads the `Booking`.
3. If no `Payment` exists for `stripeSessionId`, creates one with `status: "paid"`, `paidAt: new Date()`, `amount = session.amount_total / 100` (fallback `booking.totalAmount`), `currency = session.currency || "usd"`, `paymentIntentId`, and fees from the booking (recomputing 10%/90% only if stored values are `0`/missing).
4. If booking is not already `paid`, sets `paymentStatus: "paid"` and `bookingStatus: "confirmed"`, then decrements `Equipment.availableQuantity` by `booking.quantity` with update filter `{ _id: booking.equipmentId, availableQuantity: { $gte: booking.quantity } }`.
5. Returns the updated booking. Creation of `Payment` is idempotent via the unique `stripeSessionId`, and the booking status update is guarded by `booking.paymentStatus !== "paid"`.

#### Booking completion job (`src/jobs/bookingStatus.cron.ts`)

- Started from `server.ts` after MongoDB connects (`startBookingStatusCron()`).
- Runs once immediately on startup and then every hour at minute 0 (`cron.schedule("0 * * * *", ...)`).
- Finds bookings with `bookingStatus: "confirmed"` and `endDate < now`, sets `bookingStatus = "completed"`, saves, and calls `sendBookingCompletionEmails(booking)`.
- Emails (`src/utils/mailer.ts`) are sent via nodemailer to renter and owner when `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are all set (`SMTP_PORT === 465` enables TLS); otherwise the function silently returns.
- Uses an in-memory `isRunning` guard to avoid overlapping runs and catches/logs errors.

#### Role-request approval side effects (`src/controllers/roleRequest.controller.ts`)

- Only users whose live role is `"customer"` may create a request; at most one `pending` request per user (`409` on duplicate).
- Admin `approve`:
  - Sets request `status: "approved"`, `reviewedBy` (admin email or id), `reviewedAt`, `adminNote`.
  - Updates the Better Auth **`user`** collection directly: matches `{ email: request.userEmail } OR { id: request.userId } OR (if ObjectId-valid) { _id: ObjectId(request.userId) }` and sets `{ role: "owner", updatedAt: new Date() }`.
  - Because `verifyToken` reads the role from the DB, the user gains owner privileges on their next request even with an older token.
- Admin `request_info`: requires `adminNote`, sets status to `"needs_info"`; the customer can then edit via `PATCH /api/role-requests/me/:id`, which resets status to `"pending"`.
- Admin `reject`: sets status to `"rejected"`.
- Note: no email notification is sent, and no check prevents reviewing an already-approved/rejected request again.

#### Equipment & approvals

- New equipment starts as `pending` and is hidden from public `GET /api/equipment` and `/featured` (which filter `status: "approved"`).
- Admin approves/rejects via `PATCH /api/dashboard/admin/equipment/:id/approval` (or `PATCH /api/equipment/:id` with admin role).
- Owner edits through `PATCH /api/equipment/:id` reset status to `pending`, requiring re-approval.

---

## 5. Environment Variables & Scripts

Environment parsing lives in `src/config/env.ts`. `dotenv/config` is loaded first. `MONGODB_URI` and `JWT_SECRET` are **required** — startup throws `Missing required environment variable: <key>` if absent. All other variables are optional with defaults below.

| Variable | Required | Default | Used by / Notes |
|---|---|---|---|
| `MONGODB_URI` | Yes | — | `config/db.ts`. MongoDB connection string; database name is hard-coded as `equipment-rental-platform-db` |
| `JWT_SECRET` | Yes | — | `utils/jwt.ts` (`verifyAccessToken`, `signAccessToken`) — must match the token signer |
| `PORT` | No | `5000` | `server.ts` listen port |
| `NODE_ENV` | No | `development` | `app.ts` error handler: when `production`, 500 messages are masked |
| `CLIENT_URL` | No | `http://localhost:3000` | CORS allow-list (comma-separated supported) and Stripe `success_url`/`cancel_url` base |
| `JWT_EXPIRES_IN` | No | `7d` | `signAccessToken` expiry (helper is currently unused server-side) |
| `STRIPE_SECRET_KEY` | No | `""` (empty) | Lazy Stripe client in `booking.controller.ts`; missing → `503` on booking endpoints |
| `SMTP_HOST` | No | `""` | Nodemailer host; email disabled if host/user/pass missing |
| `SMTP_PORT` | No | `587` | Nodemailer port; `465` enables `secure: true` |
| `SMTP_USER` | No | `""` | SMTP auth user |
| `SMTP_PASS` | No | `""` | SMTP auth password |
| `MAIL_FROM` | No | `SMTP_USER` or `no-reply@geargrid.local` | Sender address on completion emails |
| `STRIPE_WEBHOOK_SECRET` | No | — | Present in the local `.env` but **not read anywhere in `src/`**; no webhook endpoint exists |

Example `.env` (create locally; `.env` is git-ignored and no `.env.example` is committed):

```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:3000

MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<optional-db>
JWT_SECRET=<shared-jwt-secret>

STRIPE_SECRET_KEY=sk_test_<stripe-secret-key>

SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=<smtp-user>
SMTP_PASS=<smtp-password>
MAIL_FROM=no-reply@example.com
```

### Scripts (`package.json`)

| Command | Script | Description |
|---|---|---|
| `npm run dev` | `tsx watch src/server.ts` | Development server with watch/reload |
| `npm run build` | `tsc` | Type-check and compile `src/` → `dist/` |
| `npm start` | `node dist/server.js` | Run compiled production build (requires `npm run build` first) |

Other package metadata: `"type": "module"`, `"main": "dist/server.js"`, Node engine `>=20`. There are no `test` or `lint` scripts.

Key dependencies: `express@^5.3.0`, `mongoose@^9.13.4`, `stripe@^23.3.0`, `jsonwebtoken@^9.0.3`, `cors`, `helmet`, `nodemailer`, `node-cron`, `dotenv`, `bcryptjs`. Dev: `typescript@^7.0.2`, `tsx`, `nodemon`, `@types/*`.

---

## Known Gaps

Based strictly on what is present/missing in the codebase:

1. **No Stripe webhook handler.** `STRIPE_WEBHOOK_SECRET` is set in `.env` but never read. Confirmation relies entirely on the client calling `POST /api/bookings/confirm-payment`; if the client never calls it (tab closed, network failure), the booking stays `unpaid`/`pending` despite a completed Stripe payment.
2. **No auth endpoints in this server.** Signup/login/session and JWT minting live outside this package (Better Auth + client token route). `signAccessToken` in `src/utils/jwt.ts` is unused; `User.model.ts` is unused.
3. **Cookie fallback won't work.** `verifyToken` checks `req.cookies?.access_token`, but `cookie-parser` is not installed or mounted, so only the `Authorization: Bearer` header is functional.
4. **Dead error-handling module.** `src/middleware/error.middleware.ts` (`AppError`, `asyncHandler`, `notFoundHandler`, `errorHandler`) is not mounted in `app.ts`; controllers rely on `next(err)` hitting the minimal inline handler instead, so Mongoose validation/cast/duplicate errors surface as generic 500s rather than 400/409.
5. **No inventory restoration.** `availableQuantity` is decremented on payment confirmation but never incremented on booking completion, admin cancellation, or refund. No cancel/refund endpoints exist despite `bookingStatus: "cancelled"`, `paymentStatus: "refunded"`, and Payment `failed`/`refunded` enum values.
6. **Cron only handles confirmed → completed.** Bookings in `pending` past `endDate` are untouched; cancelled/refunded flows are absent. The job only runs inside the long-lived `server.ts` process, so on a serverless target like Vercel it will not fire reliably without an external scheduler.
7. **Abandoned checkouts persist.** A booking is created before the Stripe session; if session creation fails or the user abandons payment, an `unpaid`/`pending` booking remains indefinitely. There is no reservation or expiry cleanup.
8. **Confirmation is not fully robust.** The quantity decrement's result (which can be `null` if stock is no longer sufficient at confirmation time) is not checked, and the confirm endpoint does not verify that the booking belongs to the requesting user (`renterId` is not compared to `req.user`).
9. **RBAC quirks.** `verifyRenter` allows `customer`, `renter`, `admin` but excludes `owner`, so owners cannot use favorites or create bookings without switching roles; `renter` is accepted by RBAC/JWT types but is not part of the Better Auth/User role enum (`customer | owner | admin`). Admins also pass `verifyOwner` and `verifyRenter`.
10. **Multi-origin `CLIENT_URL` edge case.** CORS splits `CLIENT_URL` on commas, but Stripe `success_url`/`cancel_url` interpolate the raw string, which would produce an invalid URL if multiple origins are configured.
11. **Role-request workflow gaps.** No email notification on approval/rejection/request-info; only duplicate `pending` requests are blocked (no restriction on reapplying after rejection); admins can re-review already-decided requests; approval has no uniqueness guard per user.
12. **Deployment artifacts missing.** No `vercel.json`, serverless handler entry, `.env.example`, Dockerfile, or CI config is committed in `server/` (only the `problems-solve` notes reference Vercel serverless behavior). An untracked local `problems-solve` file is present in the repo.
13. **No automated tests, lint script, or schema validation library.** Input validation is manual in controllers; the equipment text index exists but search uses escaped regex queries instead of `$text`.
