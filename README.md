# Carebridge — Emergency Healthcare & Hospital Management System (OPD + IPD/Emergency)

Carebridge is a full-stack hospital coordination platform built on **Node.js + Express + PostgreSQL (Knex) + Socket.IO** and **React + TypeScript + Vite + Leaflet**.

It integrates:
- **OPD System**: User/Patient authentication, Patient Intake, Layer-by-Layer Doctor Booking (`ChooseDoctorPage`), Doctor Calling Queue (`controllers/doctor_handle.js`), and Admin Portal.
- **IPD & Emergency Module**: Ambulance Booking, Live GPS Tracking (`amb_gps`), Transactional Bed Availability & Pre-Arrival IPD Conversion (`eme_book`), and Hospital IPD Desk.
- **Rapido-Style Driver Dispatch System (`drv_dispatch`)**: Driver Onboarding & Admin Verification, Online/Offline Heartbeat Availability, Nearest-Driver Dispatch Offers, Atomic First-to-Accept Locking, Auto-Reassignment on Decline/Timeout, and Assigned Driver Tracking Card.

---

## Schema Mapping & Additive Migration Safety

All IPD & Emergency changes are **strictly additive**. No existing OPD tables were dropped, renamed, or destructively modified.

### Existing OPD Tables Reused As-Is
| Table | Role in IPD & Emergency Module |
|---|---|
| `users` | Single auth/JWT and RBAC table (`user`/`patient`, `doctor`, `driver`, `hospital`/`hospital_admin`/`ipd_desk`, `admin`). |
| `hospitals` | Master hospital directory (`id`, `hospital_name`, `latitude`, `longitude`, etc.). Linked by FK `hospital_id` from `beds`, `emergency_bookings`, `bed_reservations`, `ipd_admissions`. |
| `patients` | Master patient identity table. Emergency bookings link via nullable `patient_id`; IPD admissions reuse or insert into `patients` on arrival. |
| `doctors` | Preserved for OPD bookings, queue calling, and optional `attending_doctor_id` on OPD-to-IPD referrals. |
| `ambulances` | Existing table reused and extended **additively** with nullable telemetry columns (`speed`, `heading`, `last_location_at`). |
| `emergency_requests` | Preserved untouched for backward compatibility. |

### New Additive Tables (`20261202100001_add_ipd_emergency_module.js`)
| Table | Purpose |
|---|---|
| `beds` | Live bed pools per hospital (`GENERAL`, `ICU`, `EMERGENCY`, `OXYGEN`) tracking `total_count`, `available_count`, `reserved_count`, `occupied_count`, and `status`. |
| `emergency_bookings` | Pre-arrival emergency & ambulance bookings (`REQUESTED` -> `AMBULANCE_ASSIGNED` -> `EN_ROUTE_PICKUP` -> `ARRIVED_PICKUP` -> `EN_ROUTE_HOSPITAL` -> `ARRIVED_HOSPITAL` -> `ADMITTED`). |
| `bed_reservations` | Transactional bed holds linked to `emergency_bookings` and `beds`. |
| `gps_locations` | Time-series GPS coordinates (`lat`, `lng`, `speed`, `heading`, `timestamp`) per ambulance and booking. |
| `ipd_admissions` | Bridges both emergency arrival conversions and OPD referrals into `patients` + `beds` (`ADMITTED`, `DISCHARGED`, `TRANSFERRED`). |

### Rapido-Style Driver Dispatch Tables (`20261202120001_add_driver_dispatch_module.js`)
| Table | Purpose |
|---|---|
| `driver_profiles` | Driver license, vehicle type (`BASIC`/`ADVANCED`/`ICU`), registration, canonical `ambulance_id`, `verification_status` (`PENDING`/`VERIFIED`/`REJECTED`), and `cancel_count`. |
| `driver_documents` | Compliance attachments (`LICENSE`, `RC`, `INSURANCE`, `ID_PROOF`) linked to `driver_profiles`. |
| `driver_availability` | Live `is_online`, `status` (`OFFLINE`/`ONLINE`/`ON_TRIP`), `current_lat`/`current_lng`, and `last_seen_at` heartbeat timestamp. |
| `dispatch_offers` | Per-booking driver offers (`PENDING`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `CANCELLED`) with `expires_at` and unique `(booking_id, driver_profile_id)` index. |

### Dispatch Configuration Environment Variables
- `DISPATCH_RADIUS_KM=25` — Maximum search radius (km) for nearby online verified drivers.
- `DISPATCH_MAX_OFFERS=5` — Top N nearest drivers notified per dispatch wave.
- `OFFER_TTL_SECONDS=30` — Countdown window before a pending offer expires and auto-reassigns.
- `HEARTBEAT_STALE_SECONDS=60` — Inactivity threshold after which the 10s scheduler marks idle online drivers `OFFLINE`.
- `DISPATCH_MAX_ATTEMPTS=10` — Cap on total dispatch offers per emergency booking before stopping reassignment.
- `GPS_PING_INTERVAL_MS=4000` — Driver active-trip GPS transmission interval (`amb_gps` also rate-limits at 2 req/sec).

### How the Dispatch Flow Works End-to-End
1. Patient submits an emergency booking via `POST /api/eme_book/book` -> `beds` row is locked (`FOR UPDATE`), 1 bed reserved, booking saved in `REQUESTED` status, and internal `eventBus` triggers `drv_dispatch`.
2. `drv_dispatch` selects top N `VERIFIED`, `ONLINE`, non-`ON_TRIP` drivers sorted by Haversine distance, creates `PENDING` `dispatch_offers` with 30s `expires_at`, and emits `dispatch:offer` to `driver:${userId}`.
3. First driver to `POST /api/drv_dispatch/offers/:id/accept` acquires row locks on both `emergency_bookings` and `dispatch_offers`: booking transitions to `AMBULANCE_ASSIGNED`, peer pending offers are `CANCELLED` (`dispatch:taken`), driver becomes `ON_TRIP`, and patient tracking receives `dispatch:assigned` with driver & OTP details.
4. Declines or 30s timeouts (`dispatchScheduler.js` ticking every 10s) exclude already-offered drivers and automatically re-dispatch to the next nearest online drivers up to `DISPATCH_MAX_ATTEMPTS`.
5. Driver posts live coordinates via `POST /api/amb_gps/location` (validated against `booking.ambulance_id`) -> patient Leaflet map updates live until hospital arrival & IPD admission (`POST /api/eme_book/bookings/:id/admit`).

### Running Migrations & Non-Destructive Seeds Safely
```bash
cd Backend
# Apply additive migrations
npx knex migrate:latest

# Populate idempotent bed pools per hospital & 5 emergency ambulances
node collections/seed/emergency_ipd_seed.js

# Roll back only the IPD/Emergency migration if needed
npx knex migrate:rollback
```

---

## Architecture & Controller Separation

- **`Backend/controllers/amb_gps.controller.js`** (`/api/amb_gps/*`): Strictly handles ambulance GPS telemetry ingestion, rate limiting, PostgreSQL `gps_locations` writes, ETA calculation, SSE streaming, and Socket.IO broadcasts to `booking:${bookingId}`.
- **`Backend/controllers/eme_book.controller.js`** (`/api/eme_book/*`): Strictly handles hospital/bed availability queries, transactional bed reservations (`SELECT ... FOR UPDATE` row locking), emergency booking lifecycle, and transactional IPD admission conversion.

---

## API Endpoints (IPD & Emergency Module)

### `amb_gps` (`/api/amb_gps`)
- `POST /api/amb_gps/location` — Driver transmits `{ ambulanceId, bookingId, lat, lng, speed, heading }`. Persists to `gps_locations` + updates `ambulances` and emits `ambulance_location_updated` to room `booking:${bookingId}`.
- `GET /api/amb_gps/location/:ambulanceId` — Latest known coordinates for an ambulance.
- `GET /api/amb_gps/history/:bookingId` — Chronological GPS trail for a booking.
- `GET /api/amb_gps/eta/:bookingId` — Live Haversine distance & ETA to pickup or destination hospital.
- `GET /api/amb_gps/stream/:bookingId` — Server-Sent Events (SSE) live stream.

### `eme_book` (`/api/eme_book`)
- `GET /api/eme_book/hospitals?lat=&lng=&bedType=&available=true` — Existing hospitals enriched with live bed counts and Haversine distance.
- `GET /api/eme_book/beds/availability?hospitalId=&bedType=` — Live bed inventory.
- `PATCH /api/eme_book/beds/:bedId` — Update bed availability or maintenance status from Hospital Desk.
- `POST /api/eme_book/check-availability` — Check bed pool capacity for `{ hospitalId, bedType, quantity }`.
- `POST /api/eme_book/book` — Atomically locks the `beds` row (`FOR UPDATE`), reserves 1 bed, optionally assigns an available ambulance (`SKIP LOCKED`), and creates `emergency_bookings` + `bed_reservations`.
- `GET /api/eme_book/bookings` & `GET /api/eme_book/bookings/:id` — Role-scoped booking list and hydrated detail view.
- `PATCH /api/eme_book/bookings/:id/status` — Update booking transit status (releases reserved bed & ambulance if `CANCELLED`).
- `GET /api/eme_book/hospitals/:hospitalId/incoming` — Hospital IPD/Emergency Desk incoming arrivals & reserved beds.
- `POST /api/eme_book/bookings/:id/admit` — Converts an emergency booking into an `ipd_admissions` record inside a transaction, linking to existing `patients` and moving reserved bed -> `OCCUPIED`.
- `GET /api/eme_book/ipd/admissions`, `POST /api/eme_book/ipd/admissions`, `PATCH /api/eme_book/ipd/admissions/:id/status` — List IPD admissions (emergency + OPD referrals), admit OPD referrals, and discharge/transfer patients.

---

## Running Backend, Frontend & Integration Tests

```bash
# Backend
cd Backend
npm install
npm start

# Integration Tests (Concurrency + GPS Socket.IO + IPD Admission)
npm test

# Frontend
cd Frontend
npm install
npm run dev
npm run build
```
