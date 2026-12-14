const db = require('../connection');
const { haversineDistanceKm } = require('../utils/geo');
const { emitBookingLocation } = require('../socket');

// Active SSE subscribers keyed by bookingId
const sseClients = new Map();

function pushToSseClients(bookingId, payload) {
  if (!bookingId) return;
  const listeners = sseClients.get(String(bookingId));
  if (!listeners || listeners.size === 0) return;

  const dataStr = `event: location\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of listeners) {
    try {
      res.write(dataStr);
    } catch {
      listeners.delete(res);
    }
  }
}

function registerSseClient(bookingId, res) {
  const key = String(bookingId);
  if (!sseClients.has(key)) {
    sseClients.set(key, new Set());
  }
  sseClients.get(key).add(res);

  return () => {
    const set = sseClients.get(key);
    if (set) {
      set.delete(res);
      if (set.size === 0) sseClients.delete(key);
    }
  };
}

/**
 * Persist an ambulance GPS location update and broadcast it to booking:${bookingId}.
 */
async function recordLocationUpdate({ ambulanceId, bookingId, lat, lng, speed, heading }, actorUser = null) {
  const ambulance = await db('ambulances').where({ id: Number(ambulanceId) }).first();
  if (!ambulance) {
    const err = new Error('Ambulance not found');
    err.statusCode = 404;
    throw err;
  }

  // Ensure driver owns this ambulance if called by a driver
  const actorRole = String(actorUser?.role || '').toLowerCase();
  if (actorUser && (actorRole === 'driver' || actorRole === 'ambulance_driver')) {
    const profile = await db('driver_profiles')
      .where({ user_id: actorUser.id })
      .first();
    const ownsAmbulance =
      ambulance.driver_id === actorUser.id ||
      (profile && profile.ambulance_id === ambulance.id);

    if (!ownsAmbulance) {
      const err = new Error('Forbidden: ambulance is not assigned to this driver');
      err.statusCode = 403;
      throw err;
    }
  }

  let resolvedBookingId = bookingId ? Number(bookingId) : null;
  if (resolvedBookingId) {
    const booking = await db('emergency_bookings').where({ id: resolvedBookingId }).first();
    if (!booking) {
      const err = new Error('Emergency booking not found');
      err.statusCode = 404;
      throw err;
    }

    if (booking.ambulance_id !== ambulance.id) {
      const err = new Error('Forbidden: this ambulance is not actively assigned to the specified booking');
      err.statusCode = 403;
      throw err;
    }

    if (['COMPLETED', 'CANCELLED', 'ADMITTED'].includes(booking.status)) {
      const err = new Error(`Cannot post trip GPS for booking in ${booking.status} status`);
      err.statusCode = 409;
      throw err;
    }
  }

  const now = new Date();
  const [inserted] = await db.transaction(async (trx) => {
    await trx('ambulances')
      .where({ id: ambulance.id })
      .update({
        current_latitude: lat,
        current_longitude: lng,
        speed: speed ?? null,
        heading: heading ?? null,
        last_location_at: now,
      });

    return trx('gps_locations')
      .insert({
        ambulance_id: ambulance.id,
        booking_id: resolvedBookingId,
        lat,
        lng,
        speed: speed ?? null,
        heading: heading ?? null,
        timestamp: now,
      })
      .returning('*');
  });

  const payload = {
    id: inserted.id,
    ambulanceId: ambulance.id,
    vehicleNumber: ambulance.vehicle_number,
    bookingId: resolvedBookingId,
    lat: Number(inserted.lat),
    lng: Number(inserted.lng),
    speed: inserted.speed != null ? Number(inserted.speed) : null,
    heading: inserted.heading != null ? Number(inserted.heading) : null,
    timestamp: inserted.timestamp,
  };

  if (resolvedBookingId) {
    emitBookingLocation(resolvedBookingId, payload);
    pushToSseClients(resolvedBookingId, payload);
  } else {
    emitBookingLocation(null, payload);
  }

  return payload;
}

/**
 * Fetch latest known GPS location for an ambulance.
 */
async function getLatestAmbulanceLocation(ambulanceId) {
  const ambulance = await db('ambulances')
    .leftJoin('users', 'ambulances.driver_id', 'users.id')
    .where('ambulances.id', Number(ambulanceId))
    .select(
      'ambulances.*',
      'users.name as driver_name',
      'users.phone_number as driver_phone'
    )
    .first();

  if (!ambulance) {
    const err = new Error('Ambulance not found');
    err.statusCode = 404;
    throw err;
  }

  const latestPing = await db('gps_locations')
    .where({ ambulance_id: ambulance.id })
    .orderBy('timestamp', 'desc')
    .orderBy('id', 'desc')
    .first();

  const lat = latestPing ? Number(latestPing.lat) : Number(ambulance.current_latitude);
  const lng = latestPing ? Number(latestPing.lng) : Number(ambulance.current_longitude);

  return {
    ambulanceId: ambulance.id,
    vehicleNumber: ambulance.vehicle_number,
    type: String(ambulance.type || '').toUpperCase(),
    status: ambulance.status,
    driverName: ambulance.driver_name || null,
    driverPhone: ambulance.driver_phone || null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    speed: latestPing?.speed != null ? Number(latestPing.speed) : ambulance.speed != null ? Number(ambulance.speed) : null,
    heading: latestPing?.heading != null ? Number(latestPing.heading) : ambulance.heading != null ? Number(ambulance.heading) : null,
    timestamp: latestPing?.timestamp || ambulance.last_location_at || ambulance.created_at,
  };
}

/**
 * Fetch chronological GPS trail for an emergency booking.
 */
async function getBookingGpsHistory(bookingId) {
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking) {
    const err = new Error('Emergency booking not found');
    err.statusCode = 404;
    throw err;
  }

  const rows = await db('gps_locations')
    .where({ booking_id: booking.id })
    .orderBy('timestamp', 'asc')
    .orderBy('id', 'asc');

  return rows.map((row) => ({
    id: row.id,
    ambulanceId: row.ambulance_id,
    bookingId: row.booking_id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    speed: row.speed != null ? Number(row.speed) : null,
    heading: row.heading != null ? Number(row.heading) : null,
    timestamp: row.timestamp,
  }));
}

/**
 * Calculate live distance and ETA for a booking using latest ambulance GPS coordinates.
 */
async function calculateBookingEta(bookingId) {
  const booking = await db('emergency_bookings')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .where('emergency_bookings.id', Number(bookingId))
    .select(
      'emergency_bookings.*',
      'hospitals.hospital_name',
      'hospitals.latitude as hospital_lat',
      'hospitals.longitude as hospital_lng'
    )
    .first();

  if (!booking) {
    const err = new Error('Emergency booking not found');
    err.statusCode = 404;
    throw err;
  }

  let currentLocation = null;
  if (booking.ambulance_id) {
    currentLocation = await getLatestAmbulanceLocation(booking.ambulance_id);
  }

  const headingToPickup = ['REQUESTED', 'AMBULANCE_ASSIGNED', 'EN_ROUTE_PICKUP'].includes(booking.status);
  const targetLat =
    headingToPickup && booking.pickup_lat != null
      ? Number(booking.pickup_lat)
      : Number(booking.hospital_lat);
  const targetLng =
    headingToPickup && booking.pickup_lng != null
      ? Number(booking.pickup_lng)
      : Number(booking.hospital_lng);

  const sourceLat = currentLocation?.lat ?? (booking.pickup_lat != null ? Number(booking.pickup_lat) : null);
  const sourceLng = currentLocation?.lng ?? (booking.pickup_lng != null ? Number(booking.pickup_lng) : null);

  const distanceKm = haversineDistanceKm(sourceLat, sourceLng, targetLat, targetLng);
  const speedKmh = currentLocation?.speed && currentLocation.speed > 5 ? currentLocation.speed : 38;
  const etaMinutes =
    distanceKm != null
      ? Math.max(1, Math.round((distanceKm / speedKmh) * 60))
      : null;

  return {
    bookingId: booking.id,
    status: booking.status,
    targetType: headingToPickup ? 'PICKUP' : 'HOSPITAL',
    hospitalName: booking.hospital_name,
    distanceKm,
    speedKmh: Number(speedKmh.toFixed(1)),
    etaMinutes,
    currentLocation,
    destination: {
      lat: Number.isFinite(targetLat) ? targetLat : null,
      lng: Number.isFinite(targetLng) ? targetLng : null,
    },
  };
}

module.exports = {
  recordLocationUpdate,
  getLatestAmbulanceLocation,
  getBookingGpsHistory,
  calculateBookingEta,
  registerSseClient,
};
