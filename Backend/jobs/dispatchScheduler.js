const db = require('../connection');
const drvDispatchService = require('../services/drv_dispatch.service');
const { emitToBooking, emitToDispatch, emitToDriver, emitToDriversOnline } = require('../socket');

let schedulerTimer = null;

/**
 * Single deterministic maintenance tick:
 * 1. Auto-marks online drivers OFFLINE if heartbeat is stale (> HEARTBEAT_STALE_SECONDS).
 * 2. Expires PENDING dispatch offers past expires_at.
 * 3. Reassigns any still-REQUESTED bookings with 0 remaining pending offers.
 */
async function runDispatchMaintenanceTick() {
  const cfg = drvDispatchService.getDispatchConfig();
  const now = new Date();
  const staleThreshold = new Date(now.getTime() - cfg.heartbeatStaleSeconds * 1000);

  // 1. Mark stale online drivers OFFLINE
  const staleDrivers = await db('driver_availability')
    .join('driver_profiles', 'driver_availability.driver_profile_id', 'driver_profiles.id')
    .where('driver_availability.is_online', true)
    .andWhere('driver_availability.status', 'ONLINE')
    .andWhere(function () {
      this.whereNull('driver_availability.last_seen_at')
        .orWhere('driver_availability.last_seen_at', '<', staleThreshold);
    })
    .select('driver_availability.id', 'driver_profiles.id as driver_profile_id', 'driver_profiles.user_id');

  if (staleDrivers.length > 0) {
    await db('driver_availability')
      .whereIn('id', staleDrivers.map((d) => d.id))
      .update({
        is_online: false,
        status: 'OFFLINE',
        updated_at: now,
      });

    for (const d of staleDrivers) {
      emitToDriversOnline('drivers:online_updated', {
        driverProfileId: d.driver_profile_id,
        userId: d.user_id,
        isOnline: false,
        status: 'OFFLINE',
      });
    }
  }

  // 2. Expire stale PENDING dispatch offers
  const expiredOffers = await db('dispatch_offers')
    .join('driver_profiles', 'dispatch_offers.driver_profile_id', 'driver_profiles.id')
    .where('dispatch_offers.status', 'PENDING')
    .andWhere('dispatch_offers.expires_at', '<=', now)
    .select('dispatch_offers.id', 'dispatch_offers.booking_id', 'driver_profiles.id as driver_profile_id', 'driver_profiles.user_id');

  if (expiredOffers.length > 0) {
    await db('dispatch_offers')
      .whereIn('id', expiredOffers.map((o) => o.id))
      .update({ status: 'EXPIRED', responded_at: now });

    const affectedBookingIds = new Set();
    for (const exp of expiredOffers) {
      affectedBookingIds.add(exp.booking_id);
      emitToDispatch(exp.booking_id, 'offer_expired', {
        offerId: exp.id,
        bookingId: exp.booking_id,
        driverProfileId: exp.driver_profile_id,
      });
      emitToDriver(exp.user_id, 'dispatch:taken', {
        offerId: exp.id,
        bookingId: exp.booking_id,
        message: 'Offer expired due to timeout.',
      });
    }

    // 3. Reassign bookings that are still REQUESTED and have no remaining PENDING offers
    for (const bookingId of affectedBookingIds) {
      const booking = await db('emergency_bookings').where({ id: bookingId }).first();
      if (!booking || booking.status !== 'REQUESTED') continue;

      const remaining = await db('dispatch_offers')
        .where({ booking_id: bookingId, status: 'PENDING' })
        .andWhere('expires_at', '>', now)
        .count('id as cnt')
        .first();

      if (Number(remaining?.cnt || 0) === 0) {
        emitToBooking(bookingId, 'dispatch:reassigning', {
          bookingId,
          message: 'Previous offers timed out. Looking for nearby ambulance...',
        });
        await drvDispatchService.dispatchBooking(bookingId);
      }
    }
  }
}

function startDispatchScheduler(intervalMs = 10000) {
  if (schedulerTimer) return schedulerTimer;
  schedulerTimer = setInterval(() => {
    runDispatchMaintenanceTick().catch((err) => {
      console.error('[DISPATCH_SCHEDULER] Tick error:', err.message);
    });
  }, intervalMs);
  schedulerTimer.unref?.();
  return schedulerTimer;
}

function stopDispatchScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  runDispatchMaintenanceTick,
  startDispatchScheduler,
  stopDispatchScheduler,
};
