# Carebridge Architecture & Implementation Plan (OPD + IPD/Emergency + Rapido-Style Driver Dispatch)

## 1. Existing Schema Entities Reused
The existing PostgreSQL database (`Emergency_Management_System`) is preserved with zero destructive changes:

- **`users`**: Reused as the single authentication & RBAC table (`id`, `name`, `email`, `phone_number`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`). Supports existing roles (`user`, `doctor`, `driver`, `admin`, `hospital`) and aliases (`patient`, `ambulance_driver`, `hospital_admin`, `ipd_desk`).
- **`hospitals`**: Reused for facility details, coordinates, and bed linkage (`hospital_id` FK).
- **`patients`**: Reused for OPD records, doctor calling queues, and IPD admissions.
- **`doctors`**: Reused for OPD appointments, queue controls, and IPD referrals.
- **`ambulances`**: Reused (`id`, `vehicle_number`, `driver_id`, `hospital_id`, `type`, `status`, `current_latitude`, `current_longitude`, `speed`, `heading`, `last_location_at`). Linked canonically via `driver_profiles.ambulance_id` once a driver is verified.
- **`beds`**, **`bed_reservations`**, **`gps_locations`**, **`ipd_admissions`**: Reused without modification (`gps_locations` accepts `booking_id = null` for idle online driver pings).
- **`emergency_bookings`**: Reused and extended **additively** with two nullable columns: `driver_id` (FK -> `users.id`, nullable) and `pickup_otp` (varchar(10), nullable).

## 2. New Tables & Relations (Additive Only)
1. **`driver_profiles`**:
   - `id` (PK)
   - `user_id` (FK -> `users.id`, UNIQUE)
   - `license_number` (varchar, not null)
   - `license_expiry` (date, not null)
   - `vehicle_type` (`BASIC` | `ADVANCED` | `ICU`)
   - `vehicle_reg_number` (varchar, not null)
   - `ambulance_id` (FK -> `ambulances.id`, nullable until verified)
   - `verification_status` (`PENDING` | `VERIFIED` | `REJECTED`, default `'PENDING'`, indexed)
   - `verified_by` (FK -> `users.id`, nullable)
   - `verified_at` (timestamp, nullable)
   - `rejection_note` (text, nullable)
   - `photo_url` (text, nullable)
   - `cancel_count` (integer, default 0 — soft penalty flag only)
   - `created_at`, `updated_at`
2. **`driver_documents`**:
   - `id` (PK)
   - `driver_profile_id` (FK -> `driver_profiles.id` ON DELETE CASCADE)
   - `doc_type` (`LICENSE` | `RC` | `INSURANCE` | `ID_PROOF`)
   - `file_url` (text, not null)
   - `uploaded_at` (timestamp)
3. **`driver_availability`**:
   - `id` (PK)
   - `driver_profile_id` (FK -> `driver_profiles.id` ON DELETE CASCADE, UNIQUE)
   - `is_online` (boolean, default false)
   - `status` (`OFFLINE` | `ONLINE` | `ON_TRIP`, default `'OFFLINE'`)
   - `current_lat` (decimal(10,7), nullable)
   - `current_lng` (decimal(10,7), nullable)
   - `last_seen_at` (timestamp, nullable)
   - `updated_at` (timestamp)
   - Index on `(is_online, last_seen_at)`
4. **`dispatch_offers`**:
   - `id` (PK)
   - `booking_id` (FK -> `emergency_bookings.id` ON DELETE CASCADE)
   - `driver_profile_id` (FK -> `driver_profiles.id` ON DELETE CASCADE)
   - `distance_km` (decimal(8,2), nullable)
   - `status` (`PENDING` | `ACCEPTED` | `DECLINED` | `EXPIRED` | `CANCELLED`, default `'PENDING'`)
   - `decline_reason` (text, nullable)
   - `offered_at` (timestamp, default now)
   - `responded_at` (timestamp, nullable)
   - `expires_at` (timestamp, not null)
   - Unique index on `(booking_id, driver_profile_id)` to prevent duplicate offers
   - Indexes on `(booking_id, status)`, `(driver_profile_id, status)`, and `(expires_at)`

## 3. Migration Safety Plan (Additive & Reversible)
- Implemented as a single additive Knex migration (`Backend/collections/migration/20261202120001_add_driver_dispatch_module.js`) guarded with `hasTable` / `hasColumn` checks.
- No existing table or column is dropped, renamed, or destructively altered.
- `down()` drops only `dispatch_offers`, `driver_availability`, `driver_documents`, `driver_profiles` in reverse FK order and removes the two additive columns (`driver_id`, `pickup_otp`) on `emergency_bookings`.

## 4. How Existing OPD & IPD Flows Stay Untouched
- Existing OPD endpoints (`/api/signup`, `/api/login`, `/api/patient_form_fillup`, `/api/users/booking/*`, `/api/doctor/queue*`, `/api/admin/*`) remain unchanged.
- Strict controller boundaries:
  - `amb_gps` (`/api/amb_gps/*`): GPS ingestion, assignment validation (`booking.ambulance_id === driver's ambulance`), ETA, history, SSE/Socket streaming.
  - `eme_book` (`/api/eme_book/*`): Bed availability, atomic bed reservation (`FOR UPDATE`), emergency booking creation (`REQUESTED` state), status transitions, and IPD admission. Emits an internal event via `Backend/utils/eventBus.js` on booking creation instead of coupling directly to dispatch code.
  - `drv_dispatch` (`/api/drv_dispatch/*`): Driver onboarding, admin verification, online/offline availability, heartbeat, offer dispatch, atomic accept/decline (`SELECT ... FOR UPDATE`), reassignment scheduler, and trip lifecycle wrappers.

## 5. Dispatch State Machine (Text Diagram)

```text
[Patient Submits Emergency Booking via eme_book]
                     |
                     v
           Booking: REQUESTED
                     |
                     v (Internal Event -> drv_dispatch.dispatchBooking)
     Find top N VERIFIED, ONLINE, not ON_TRIP drivers within DISPATCH_RADIUS_KM
     (excluding drivers already offered on this booking; capped at DISPATCH_MAX_ATTEMPTS)
                     |
        +------------+------------+
        | No candidates           | Candidates found
        v                         v
  Wait / Retryable        Create dispatch_offers (PENDING, expires_at = now + OFFER_TTL_SECONDS)
  (Booking REQUESTED)     Emit `dispatch:offer` -> room `driver:${userId}`
                                  |
         +------------------------+------------------------+
         |                        |                        |
         v (Driver Accepts)       v (Driver Declines)      v (Scheduler > expires_at)
   Atomic TX (FOR UPDATE)    Offer -> DECLINED        Offer -> EXPIRED
   - Offer -> ACCEPTED       Emit `offer_declined`    Emit `offer_expired`
   - Others -> CANCELLED          |                        |
   - Booking -> AMBULANCE_ASSIGNED+----------->------------+
   - Driver -> ON_TRIP                        |
   - Emit `dispatch:assigned` -> booking:id   v
   - Emit `dispatch:taken` -> other drivers   If 0 PENDING offers remain -> Reassign Routine
         |
         v
   Driver Trip Lifecycle (via drv_dispatch / eme_book + amb_gps pings)
   EN_ROUTE_PICKUP -> ARRIVED_PICKUP -> EN_ROUTE_HOSPITAL -> ARRIVED_HOSPITAL
         |                                                       |
         | (Driver Cancels Mid-Trip)                             v (Hospital Desk Admit)
         +-> Driver cancel_count++ & OFFLINE/ONLINE         IPD: ADMITTED
         +-> Booking -> REQUESTED & Reassign                     +-> Driver -> ONLINE
```
