const db = require('../connection');
const { haversineDistanceKm } = require('../utils/geo');
const eventBus = require('../utils/eventBus');
const {
  emitBookingUpdate,
  emitToDriver,
  emitToBooking,
  emitToDispatch,
  emitToDriversOnline,
} = require('../socket');
const emeBookService = require('./eme_book.service');

function getDispatchConfig() {
  return {
    radiusKm: Number(process.env.DISPATCH_RADIUS_KM || 20),
    maxOffers: Number(process.env.DISPATCH_MAX_OFFERS || 50),
    offerTtlSeconds: Number(process.env.OFFER_TTL_SECONDS || 30),
    heartbeatStaleSeconds: Number(process.env.HEARTBEAT_STALE_SECONDS || 60),
    maxAttempts: Number(process.env.DISPATCH_MAX_ATTEMPTS || 50),
    gpsIntervalMs: Number(process.env.GPS_PING_INTERVAL_MS || 2000),
  };
}

/**
 * Resolve authenticated driver's profile (throws 404 if not onboarded yet).
 */
async function requireDriverProfile(userId) {
  const profile = await db('driver_profiles').where({ user_id: Number(userId) }).first();
  if (!profile) {
    const err = new Error('Driver profile not found. Please register as a driver first.');
    err.statusCode = 404;
    throw err;
  }
  return profile;
}

/**
 * Register driver onboarding profile + initial availability + optional documents.
 */
async function registerDriver(userId, payload) {
  const existing = await db('driver_profiles').where({ user_id: Number(userId) }).first();
  if (existing) {
    const err = new Error('A driver profile already exists for this user account.');
    err.statusCode = 409;
    throw err;
  }

  const created = await db.transaction(async (trx) => {
    const [profile] = await trx('driver_profiles')
      .insert({
        user_id: Number(userId),
        license_number: payload.license_number,
        license_expiry: payload.license_expiry,
        vehicle_type: String(payload.vehicle_type).toUpperCase(),
        vehicle_reg_number: payload.vehicle_reg_number.toUpperCase(),
        photo_url: payload.photo_url || null,
        verification_status: 'PENDING',
      })
      .returning('*');

    await trx('driver_availability').insert({
      driver_profile_id: profile.id,
      is_online: false,
      status: 'OFFLINE',
    });

    if (Array.isArray(payload.documents) && payload.documents.length > 0) {
      await trx('driver_documents').insert(
        payload.documents.map((doc) => ({
          driver_profile_id: profile.id,
          doc_type: String(doc.doc_type).toUpperCase(),
          file_url: doc.file_url,
        }))
      );
    }

    return profile;
  });

  return getDriverMe(userId);
}

/**
 * Attach a verification document to the driver's profile.
 */
async function attachDriverDocument(userId, { doc_type, file_url }) {
  const profile = await requireDriverProfile(userId);
  const [doc] = await db('driver_documents')
    .insert({
      driver_profile_id: profile.id,
      doc_type: String(doc_type).toUpperCase(),
      file_url,
    })
    .returning('*');

  return doc;
}

/**
 * Fetch current driver's profile, documents, availability, linked ambulance, and active trip.
 */
async function getDriverMe(userId) {
  const user = await db('users').where({ id: Number(userId) }).select('id', 'name', 'email', 'phone_number', 'role').first();
  const profile = await db('driver_profiles').where({ user_id: Number(userId) }).first();

  if (!profile) {
    return {
      user,
      profile: null,
      documents: [],
      availability: null,
      ambulance: null,
      activeTrip: null,
    };
  }

  const [documents, availability, ambulance, activeTrip] = await Promise.all([
    db('driver_documents').where({ driver_profile_id: profile.id }).orderBy('id', 'asc'),
    db('driver_availability').where({ driver_profile_id: profile.id }).first(),
    profile.ambulance_id ? db('ambulances').where({ id: profile.ambulance_id }).first() : null,
    db('emergency_bookings')
      .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
      .where('emergency_bookings.driver_id', Number(userId))
      .whereNotIn('emergency_bookings.status', ['COMPLETED', 'CANCELLED', 'ADMITTED'])
      .select('emergency_bookings.*', 'hospitals.hospital_name', 'hospitals.phone_no as hospital_phone', 'hospitals.latitude as hospital_lat', 'hospitals.longitude as hospital_lng')
      .orderBy('emergency_bookings.id', 'desc')
      .first(),
  ]);

  return {
    user,
    profile,
    documents,
    availability,
    ambulance,
    activeTrip: activeTrip || null,
  };
}

/**
 * Update vehicle/license details (blocked once VERIFIED unless reopened by admin).
 */
async function updateDriverProfile(userId, updates) {
  const profile = await requireDriverProfile(userId);
  if (profile.verification_status === 'VERIFIED') {
    const err = new Error('Verified driver profile cannot be modified directly. Contact admin.');
    err.statusCode = 403;
    throw err;
  }

  await db('driver_profiles')
    .where({ id: profile.id })
    .update({
      ...(updates.license_number ? { license_number: updates.license_number } : {}),
      ...(updates.license_expiry ? { license_expiry: updates.license_expiry } : {}),
      ...(updates.vehicle_type ? { vehicle_type: String(updates.vehicle_type).toUpperCase() } : {}),
      ...(updates.vehicle_reg_number ? { vehicle_reg_number: updates.vehicle_reg_number.toUpperCase() } : {}),
      ...(updates.photo_url !== undefined ? { photo_url: updates.photo_url } : {}),
      verification_status: 'PENDING',
      updated_at: new Date(),
    });

  return getDriverMe(userId);
}

/**
 * Admin: List driver profiles (defaults to PENDING) with documents and user contact info.
 */
async function listPendingDrivers(statusFilter = 'PENDING') {
  const q = db('driver_profiles')
    .leftJoin('users', 'driver_profiles.user_id', 'users.id')
    .leftJoin('ambulances', 'driver_profiles.ambulance_id', 'ambulances.id')
    .select(
      'driver_profiles.*',
      'users.name as driver_name',
      'users.email as driver_email',
      'users.phone_number as driver_phone',
      'ambulances.vehicle_number as linked_vehicle_number',
      'ambulances.status as ambulance_status'
    )
    .orderBy('driver_profiles.id', 'desc');

  if (statusFilter && statusFilter !== 'ALL') {
    q.where('driver_profiles.verification_status', String(statusFilter).toUpperCase());
  }

  const profiles = await q;
  const profileIds = profiles.map((p) => p.id);
  const docs = profileIds.length
    ? await db('driver_documents').whereIn('driver_profile_id', profileIds).orderBy('id', 'asc')
    : [];

  const docsMap = new Map();
  for (const d of docs) {
    if (!docsMap.has(d.driver_profile_id)) docsMap.set(d.driver_profile_id, []);
    docsMap.get(d.driver_profile_id).push(d);
  }

  return profiles.map((p) => ({
    ...p,
    documents: docsMap.get(p.id) || [],
  }));
}

/**
 * Admin: Verify or reject a driver profile; on VERIFIED auto-links or provisions an ambulance row.
 */
async function verifyDriverProfile(profileId, adminUserId, { status, note, hospitalId }) {
  const nextStatus = String(status).toUpperCase();
  if (!['VERIFIED', 'REJECTED', 'PENDING'].includes(nextStatus)) {
    const err = new Error('Invalid verification status');
    err.statusCode = 400;
    throw err;
  }

  return await db.transaction(async (trx) => {
    const profile = await trx('driver_profiles').where({ id: Number(profileId) }).forUpdate().first();
    if (!profile) {
      const err = new Error('Driver profile not found');
      err.statusCode = 404;
      throw err;
    }

    let ambulanceId = profile.ambulance_id;

    if (nextStatus === 'VERIFIED' && !ambulanceId) {
      // Try matching an existing ambulance by vehicle_reg_number or unassigned pool, else create one
      let amb = await trx('ambulances')
        .whereRaw('LOWER(vehicle_number) = ?', [profile.vehicle_reg_number.toLowerCase()])
        .first();

      if (!amb) {
        const defaultHospital = hospitalId
          ? await trx('hospitals').where({ id: Number(hospitalId) }).first()
          : await trx('hospitals').orderBy('id', 'asc').first();

        const [createdAmb] = await trx('ambulances')
          .insert({
            vehicle_number: profile.vehicle_reg_number,
            driver_id: profile.user_id,
            hospital_id: defaultHospital?.id || null,
            type: String(profile.vehicle_type || 'basic').toLowerCase(),
            status: 'available',
            current_latitude: defaultHospital?.latitude || 23.5204,
            current_longitude: defaultHospital?.longitude || 87.3119,
          })
          .returning('*');
        amb = createdAmb;
      } else {
        await trx('ambulances')
          .where({ id: amb.id })
          .update({
            driver_id: profile.user_id,
            type: String(profile.vehicle_type || 'basic').toLowerCase(),
          });
      }

      ambulanceId = amb.id;
    }

    const [updated] = await trx('driver_profiles')
      .where({ id: profile.id })
      .update({
        verification_status: nextStatus,
        verified_by: adminUserId,
        verified_at: nextStatus === 'VERIFIED' ? new Date() : null,
        rejection_note: note || null,
        ambulance_id: ambulanceId,
        updated_at: new Date(),
      })
      .returning('*');

    return updated;
  });
}

/**
 * Driver: Toggle ONLINE/OFFLINE availability and mirror idle GPS ping to gps_locations (booking_id = null).
 */
async function setDriverAvailability(userId, { isOnline, lat, lng }) {
  const profile = await requireDriverProfile(userId);
  if (profile.verification_status !== 'VERIFIED') {
    const err = new Error('Only VERIFIED drivers can go online');
    err.statusCode = 403;
    throw err;
  }

  const now = new Date();
  const availability = await db('driver_availability').where({ driver_profile_id: profile.id }).first();
  if (isOnline && availability?.status === 'ON_TRIP') {
    return availability;
  }

  const nextLat = lat ?? availability?.current_lat ?? 23.5204;
  const nextLng = lng ?? availability?.current_lng ?? 87.3119;
  const nextStatus = isOnline ? 'ONLINE' : 'OFFLINE';

  const [updated] = await db('driver_availability')
    .where({ driver_profile_id: profile.id })
    .update({
      is_online: Boolean(isOnline),
      status: nextStatus,
      current_lat: nextLat,
      current_lng: nextLng,
      last_seen_at: now,
      updated_at: now,
    })
    .returning('*');

  if (isOnline && profile.ambulance_id && nextLat != null && nextLng != null) {
    await db('ambulances').where({ id: profile.ambulance_id }).update({
      current_latitude: nextLat,
      current_longitude: nextLng,
      last_location_at: now,
    });

    await db('gps_locations').insert({
      ambulance_id: profile.ambulance_id,
      booking_id: null,
      lat: nextLat,
      lng: nextLng,
      timestamp: now,
    });
  }

  emitToDriversOnline('drivers:online_updated', {
    driverProfileId: profile.id,
    userId: profile.user_id,
    isOnline: updated.is_online,
    status: updated.status,
    lat: Number(updated.current_lat),
    lng: Number(updated.current_lng),
    lastSeenAt: updated.last_seen_at,
  });

  // If driver just came ONLINE, also check if any REQUESTED booking still needs offers
  if (isOnline) {
    const waitingBookings = await db('emergency_bookings')
      .where({ status: 'REQUESTED' })
      .orderBy('id', 'asc')
      .limit(3);
    for (const b of waitingBookings) {
      await dispatchBooking(b.id).catch(() => {});
    }
  }

  return updated;
}

/**
 * Driver: Periodic heartbeat while ONLINE keeping last_seen_at fresh and mirroring idle ping.
 */
async function recordDriverHeartbeat(userId, { lat, lng }) {
  const profile = await requireDriverProfile(userId);
  if (profile.verification_status !== 'VERIFIED') {
    const err = new Error('Driver must be VERIFIED');
    err.statusCode = 403;
    throw err;
  }

  const now = new Date();
  const availability = await db('driver_availability').where({ driver_profile_id: profile.id }).first();
  if (!availability || !availability.is_online) {
    const err = new Error('Driver must be ONLINE to send heartbeat');
    err.statusCode = 409;
    throw err;
  }

  const nextLat = lat ?? availability.current_lat;
  const nextLng = lng ?? availability.current_lng;

  const [updated] = await db('driver_availability')
    .where({ driver_profile_id: profile.id })
    .update({
      current_lat: nextLat,
      current_lng: nextLng,
      last_seen_at: now,
      updated_at: now,
    })
    .returning('*');

  if (profile.ambulance_id && nextLat != null && nextLng != null && availability.status === 'ONLINE') {
    await db('ambulances').where({ id: profile.ambulance_id }).update({
      current_latitude: nextLat,
      current_longitude: nextLng,
      last_location_at: now,
    });
    await db('gps_locations').insert({
      ambulance_id: profile.ambulance_id,
      booking_id: null,
      lat: nextLat,
      lng: nextLng,
      timestamp: now,
    });
  }

  emitToDriversOnline('drivers:online_updated', {
    driverProfileId: profile.id,
    userId: profile.user_id,
    isOnline: updated.is_online,
    status: updated.status,
    lat: Number(updated.current_lat),
    lng: Number(updated.current_lng),
    lastSeenAt: updated.last_seen_at,
  });

  return updated;
}

/**
 * Core Rapido-style dispatch routine:
 * Finds nearest VERIFIED, ONLINE, not ON_TRIP drivers within DISPATCH_RADIUS_KM,
 * excludes already-offered drivers, inserts PENDING offers with expires_at, and notifies via Socket.IO.
 */
async function dispatchBooking(bookingId) {
  const cfg = getDispatchConfig();
  const booking = await db('emergency_bookings')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .where('emergency_bookings.id', Number(bookingId))
    .select(
      'emergency_bookings.*',
      'hospitals.hospital_name',
      'hospitals.address as hospital_address',
      'hospitals.phone_no as hospital_phone',
      'hospitals.latitude as hospital_latitude',
      'hospitals.longitude as hospital_longitude'
    )
    .first();

  if (!booking || booking.status !== 'REQUESTED') {
    return { dispatched: false, reason: 'Booking not in REQUESTED status', offers: [] };
  }

  const priorOffers = await db('dispatch_offers').where({ booking_id: booking.id });
  if (priorOffers.length >= cfg.maxAttempts) {
    emitToBooking(booking.id, 'dispatch:no_driver', {
      bookingId: booking.id,
      message: 'No driver found after maximum dispatch attempts. Please retry or call hospital.',
    });
    return { dispatched: false, reason: 'Max dispatch attempts reached', offers: [] };
  }

  const excludedProfileIds = new Set(priorOffers.map((o) => o.driver_profile_id));
  const pickupLat = booking.pickup_lat != null ? Number(booking.pickup_lat) : null;
  const pickupLng = booking.pickup_lng != null ? Number(booking.pickup_lng) : null;

  const candidates = await db('driver_profiles')
    .join('driver_availability', 'driver_profiles.id', 'driver_availability.driver_profile_id')
    .join('users', 'driver_profiles.user_id', 'users.id')
    .where('driver_profiles.verification_status', 'VERIFIED')
    .andWhere('driver_availability.is_online', true)
    .andWhere('driver_availability.status', 'ONLINE')
    .select(
      'driver_profiles.id as driver_profile_id',
      'driver_profiles.user_id',
      'driver_profiles.vehicle_type',
      'driver_profiles.vehicle_reg_number',
      'driver_profiles.ambulance_id',
      'driver_availability.current_lat',
      'driver_availability.current_lng',
      'users.name as driver_name'
    );

  const eligible = candidates
    .filter((c) => !excludedProfileIds.has(c.driver_profile_id))
    .map((c) => {
      const dKm =
        pickupLat != null && pickupLng != null && c.current_lat != null && c.current_lng != null
          ? haversineDistanceKm(pickupLat, pickupLng, c.current_lat, c.current_lng)
          : 0;
      return { ...c, distanceKm: dKm };
    })
    .filter((c) => c.distanceKm == null || c.distanceKm <= cfg.radiusKm)
    .sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));

  const remainingCap = Math.max(0, cfg.maxAttempts - priorOffers.length);
  const selected = eligible.slice(0, Math.min(cfg.maxOffers, remainingCap));

  if (selected.length === 0) {
    return { dispatched: false, reason: 'No eligible online verified drivers nearby', offers: [] };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + cfg.offerTtlSeconds * 1000);
  const insertedOffers = [];

  for (const cand of selected) {
    try {
      const [offer] = await db('dispatch_offers')
        .insert({
          booking_id: booking.id,
          driver_profile_id: cand.driver_profile_id,
          distance_km: cand.distanceKm,
          status: 'PENDING',
          offered_at: now,
          expires_at: expiresAt,
        })
        .returning('*');

      insertedOffers.push(offer);

      const offerPayload = {
        offerId: offer.id,
        bookingId: booking.id,
        patientName: booking.patient_name,
        age: booking.age,
        gender: booking.gender,
        contactPhone: booking.contact_phone,
        emergencyType: booking.emergency_type,
        symptoms: booking.symptoms,
        pickupAddress: booking.pickup_address,
        pickupLat,
        pickupLng,
        hospitalId: booking.hospital_id,
        hospitalName: booking.hospital_name,
        hospitalLat: booking.hospital_latitude != null ? Number(booking.hospital_latitude) : null,
        hospitalLng: booking.hospital_longitude != null ? Number(booking.hospital_longitude) : null,
        bedType: booking.bed_type,
        distanceKm: cand.distanceKm,
        expiresAt: offer.expires_at,
        ttlSeconds: cfg.offerTtlSeconds,
      };

      emitToDriver(cand.user_id, 'dispatch:offer', offerPayload);
      emitToDispatch(booking.id, 'offer_sent', {
        offerId: offer.id,
        bookingId: booking.id,
        driverProfileId: cand.driver_profile_id,
        distanceKm: cand.distanceKm,
        expiresAt: offer.expires_at,
      });
    } catch (err) {
      if (err.code !== '23505') {
        console.error('[DRV_DISPATCH] Failed inserting offer:', err.message);
      }
    }
  }

  return { dispatched: insertedOffers.length > 0, offers: insertedOffers };
}

/**
 * Get current PENDING, non-expired offers for logged-in driver.
 */
async function getPendingOffersForDriver(userId) {
  const profile = await requireDriverProfile(userId);
  const now = new Date();

  return await db('dispatch_offers')
    .join('emergency_bookings', 'dispatch_offers.booking_id', 'emergency_bookings.id')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .where('dispatch_offers.driver_profile_id', profile.id)
    .andWhere('dispatch_offers.status', 'PENDING')
    .andWhere('dispatch_offers.expires_at', '>', now)
    .andWhere('emergency_bookings.status', 'REQUESTED')
    .select(
      'dispatch_offers.*',
      'emergency_bookings.patient_name',
      'emergency_bookings.age',
      'emergency_bookings.gender',
      'emergency_bookings.contact_phone',
      'emergency_bookings.emergency_type',
      'emergency_bookings.symptoms',
      'emergency_bookings.pickup_address',
      'emergency_bookings.pickup_lat',
      'emergency_bookings.pickup_lng',
      'emergency_bookings.bed_type',
      'emergency_bookings.hospital_id',
      'hospitals.hospital_name',
      'hospitals.address as hospital_address',
      'hospitals.phone_no as hospital_phone',
      'hospitals.latitude as hospital_lat',
      'hospitals.longitude as hospital_lng'
    )
    .orderBy('dispatch_offers.id', 'desc');
}

/**
 * Get single offer detail scoped to logged-in driver.
 */
async function getOfferDetailForDriver(userId, offerId) {
  const profile = await requireDriverProfile(userId);
  const offer = await db('dispatch_offers')
    .join('emergency_bookings', 'dispatch_offers.booking_id', 'emergency_bookings.id')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .where('dispatch_offers.id', Number(offerId))
    .andWhere('dispatch_offers.driver_profile_id', profile.id)
    .select(
      'dispatch_offers.*',
      'emergency_bookings.patient_name',
      'emergency_bookings.age',
      'emergency_bookings.gender',
      'emergency_bookings.contact_phone',
      'emergency_bookings.emergency_type',
      'emergency_bookings.symptoms',
      'emergency_bookings.pickup_address',
      'emergency_bookings.pickup_lat',
      'emergency_bookings.pickup_lng',
      'emergency_bookings.bed_type',
      'emergency_bookings.hospital_id',
      'emergency_bookings.status as booking_status',
      'hospitals.hospital_name',
      'hospitals.phone_no as hospital_phone'
    )
    .first();

  if (!offer) {
    const err = new Error('Dispatch offer not found for this driver');
    err.statusCode = 404;
    throw err;
  }
  return offer;
}

/**
 * Atomic Rapido-style Accept:
 * Locks BOTH booking and offer with SELECT ... FOR UPDATE. First winner assigns ambulance & cancels all peer offers.
 */
async function acceptOffer(userId, offerId) {
  const profile = await requireDriverProfile(userId);
  if (profile.verification_status !== 'VERIFIED') {
    const err = new Error('Driver must be VERIFIED to accept offers');
    err.statusCode = 403;
    throw err;
  }

  const availability = await db('driver_availability').where({ driver_profile_id: profile.id }).first();
  if (!availability || !availability.is_online) {
    const err = new Error('Driver must be ONLINE to accept offers');
    err.statusCode = 409;
    throw err;
  }

  if (availability.status === 'ON_TRIP') {
    const err = new Error('Driver is already ON_TRIP');
    err.statusCode = 409;
    throw err;
  }

  const now = new Date();
  const txResult = await db.transaction(async (trx) => {
    const offer = await trx('dispatch_offers')
      .where({ id: Number(offerId), driver_profile_id: profile.id })
      .forUpdate()
      .first();

    if (!offer) {
      const err = new Error('Dispatch offer not found for this driver');
      err.statusCode = 404;
      throw err;
    }

    const booking = await trx('emergency_bookings')
      .where({ id: offer.booking_id })
      .forUpdate()
      .first();

    if (!booking) {
      const err = new Error('Booking not found');
      err.statusCode = 404;
      throw err;
    }

    if (booking.status !== 'REQUESTED' || offer.status !== 'PENDING' || new Date(offer.expires_at) <= now) {
      let acceptedBy = null;
      if (booking.driver_id || booking.ambulance_id) {
        const [winUser, winProfile, winAmb] = await Promise.all([
          booking.driver_id
            ? trx('users').where({ id: booking.driver_id }).select('id', 'name', 'phone_number').first()
            : null,
          booking.driver_id
            ? trx('driver_profiles')
                .where({ user_id: booking.driver_id })
                .select('vehicle_reg_number', 'vehicle_type', 'photo_url')
                .first()
            : null,
          booking.ambulance_id
            ? trx('ambulances').where({ id: booking.ambulance_id }).select('vehicle_number', 'type').first()
            : null,
        ]);
        if (winUser || winProfile || winAmb) {
          acceptedBy = {
            userId: winUser?.id || booking.driver_id || null,
            name: winUser?.name || 'Assigned Driver',
            phone: winUser?.phone_number || null,
            vehicleNumber: winProfile?.vehicle_reg_number || winAmb?.vehicle_number || null,
            vehicleType:
              winProfile?.vehicle_type || (winAmb?.type ? String(winAmb.type).toUpperCase() : null),
            photoUrl: winProfile?.photo_url || null,
          };
        }
      }

      const msg = acceptedBy
        ? `Request already accepted by ${acceptedBy.name}${acceptedBy.vehicleNumber ? ` (${acceptedBy.vehicleNumber})` : ''}`
        : `Offer is no longer available (booking=${booking.status}, offer=${offer.status})`;
      const err = new Error(msg);
      err.statusCode = 409;
      err.details = { bookingStatus: booking.status, offerStatus: offer.status, acceptedBy };
      throw err;
    }

    // Resolve canonical ambulance linked to verified driver profile
    let ambulanceId = profile.ambulance_id;
    if (!ambulanceId) {
      const existingAmb = await trx('ambulances').where({ driver_id: profile.user_id }).first();
      if (existingAmb) ambulanceId = existingAmb.id;
    }

    await trx('dispatch_offers')
      .where({ id: offer.id })
      .update({ status: 'ACCEPTED', responded_at: now });

    // Fetch other pending offers to notify drivers it's taken, then cancel them
    const otherPending = await trx('dispatch_offers')
      .join('driver_profiles', 'dispatch_offers.driver_profile_id', 'driver_profiles.id')
      .where('dispatch_offers.booking_id', booking.id)
      .andWhereNot('dispatch_offers.id', offer.id)
      .andWhere('dispatch_offers.status', 'PENDING')
      .select('dispatch_offers.id', 'driver_profiles.user_id');

    if (otherPending.length > 0) {
      await trx('dispatch_offers')
        .whereIn('id', otherPending.map((o) => o.id))
        .update({ status: 'CANCELLED', responded_at: now });
    }

    const [updatedBooking] = await trx('emergency_bookings')
      .where({ id: booking.id })
      .update({
        status: 'AMBULANCE_ASSIGNED',
        ambulance_id: ambulanceId,
        driver_id: profile.user_id,
        updated_at: now,
      })
      .returning('*');

    if (ambulanceId) {
      await trx('ambulances')
        .where({ id: ambulanceId })
        .update({
          status: 'busy',
          driver_id: profile.user_id,
          current_latitude: availability.current_lat ?? undefined,
          current_longitude: availability.current_lng ?? undefined,
        });
    }

    await trx('driver_availability')
      .where({ driver_profile_id: profile.id })
      .update({ status: 'ON_TRIP', is_online: true, updated_at: now });

    const driverUser = await trx('users').where({ id: profile.user_id }).select('id', 'name', 'phone_number').first();

    return {
      booking: updatedBooking,
      offer,
      otherPending,
      assignedDriver: {
        userId: profile.user_id,
        name: driverUser?.name || 'Assigned Driver',
        phone: driverUser?.phone_number || null,
        photoUrl: profile.photo_url || null,
        vehicleNumber: profile.vehicle_reg_number,
        vehicleType: profile.vehicle_type,
        pickupOtp: updatedBooking.pickup_otp,
        ambulanceId,
      },
    };
  });

  // Notify patient tracking room, dispatch lifecycle room, hospital desk, and peer drivers
  emitToBooking(txResult.booking.id, 'dispatch:assigned', {
    bookingId: txResult.booking.id,
    status: txResult.booking.status,
    assignedDriver: txResult.assignedDriver,
  });

  emitToDispatch(txResult.booking.id, 'dispatch:accepted', {
    bookingId: txResult.booking.id,
    offerId: txResult.offer.id,
    driverProfileId: profile.id,
  });

  emitBookingUpdate(txResult.booking.id, txResult.booking.hospital_id, {
    type: 'ambulance_assigned',
    bookingId: txResult.booking.id,
    hospitalId: txResult.booking.hospital_id,
    status: txResult.booking.status,
    assignedDriver: txResult.assignedDriver,
  });

  for (const peer of txResult.otherPending) {
    emitToDriver(peer.user_id, 'dispatch:taken', {
      bookingId: txResult.booking.id,
      offerId: peer.id,
      message: 'This emergency request was accepted by another nearby ambulance.',
    });
  }

  return {
    booking: txResult.booking,
    assignedDriver: txResult.assignedDriver,
    nextStatus: 'EN_ROUTE_PICKUP',
  };
}

/**
 * Driver declines an offer; auto-reassigns to next nearest drivers if no pending offers remain.
 */
async function declineOffer(userId, offerId, reason = null) {
  const profile = await requireDriverProfile(userId);
  const now = new Date();

  const offer = await db('dispatch_offers')
    .where({ id: Number(offerId), driver_profile_id: profile.id })
    .first();

  if (!offer) {
    const err = new Error('Dispatch offer not found');
    err.statusCode = 404;
    throw err;
  }

  if (offer.status !== 'PENDING') {
    const err = new Error(`Offer already ${offer.status}`);
    err.statusCode = 409;
    throw err;
  }

  await db('dispatch_offers')
    .where({ id: offer.id })
    .update({
      status: 'DECLINED',
      decline_reason: reason,
      responded_at: now,
    });

  emitToDispatch(offer.booking_id, 'offer_declined', {
    offerId: offer.id,
    bookingId: offer.booking_id,
    driverProfileId: profile.id,
    reason,
  });

  const remainingPending = await db('dispatch_offers')
    .where({ booking_id: offer.booking_id, status: 'PENDING' })
    .andWhere('expires_at', '>', now)
    .count('id as cnt')
    .first();

  let reassigned = false;
  if (Number(remainingPending?.cnt || 0) === 0) {
    emitToBooking(offer.booking_id, 'dispatch:reassigning', {
      bookingId: offer.booking_id,
      message: 'Looking for nearby ambulance...',
    });
    const res = await dispatchBooking(offer.booking_id);
    reassigned = res.dispatched;
    if (!res.dispatched) {
      emitToDispatch(offer.booking_id, 'dispatch:all_declined', {
        bookingId: offer.booking_id,
      });
    }
  }

  return { declined: true, reassigned };
}

/**
 * Driver cancels an accepted trip mid-route: increments soft cancel_count, resets booking to REQUESTED, and re-dispatches.
 */
async function driverCancelTrip(userId, bookingId, reason = null) {
  const profile = await requireDriverProfile(userId);
  const now = new Date();

  const booking = await db.transaction(async (trx) => {
    const row = await trx('emergency_bookings')
      .where({ id: Number(bookingId) })
      .forUpdate()
      .first();

    if (!row) {
      const err = new Error('Booking not found');
      err.statusCode = 404;
      throw err;
    }

    if (row.driver_id !== Number(userId) && row.ambulance_id !== profile.ambulance_id) {
      const err = new Error('Forbidden: this trip is not assigned to you');
      err.statusCode = 403;
      throw err;
    }

    if (['ADMITTED', 'COMPLETED', 'CANCELLED'].includes(row.status)) {
      const err = new Error(`Cannot cancel trip in ${row.status} status`);
      err.statusCode = 409;
      throw err;
    }

    await trx('driver_profiles')
      .where({ id: profile.id })
      .update({
        cancel_count: trx.raw('COALESCE(cancel_count, 0) + 1'),
        updated_at: now,
      });

    await trx('driver_availability')
      .where({ driver_profile_id: profile.id })
      .update({ status: 'ONLINE', is_online: true, updated_at: now });

    await trx('dispatch_offers')
      .where({ booking_id: row.id, driver_profile_id: profile.id })
      .update({ status: 'CANCELLED', decline_reason: reason, responded_at: now });

    if (row.ambulance_id) {
      await trx('ambulances').where({ id: row.ambulance_id }).update({ status: 'available' });
    }

    const [resetBooking] = await trx('emergency_bookings')
      .where({ id: row.id })
      .update({
        status: 'REQUESTED',
        ambulance_id: null,
        driver_id: null,
        notes: reason ? `${row.notes ? `${row.notes} | ` : ''}Driver cancelled: ${reason}` : row.notes,
        updated_at: now,
      })
      .returning('*');

    return resetBooking;
  });

  emitToBooking(booking.id, 'dispatch:reassigning', {
    bookingId: booking.id,
    message: 'Assigned driver cancelled. Looking for nearby ambulance...',
  });

  const redispatch = await dispatchBooking(booking.id);
  return { cancelled: true, reassigned: redispatch.dispatched, booking };
}

/**
 * List driver's active or past trips.
 */
async function getDriverTrips(userId, statusFilter = 'active') {
  const profile = await requireDriverProfile(userId);
  const query = db('emergency_bookings')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .leftJoin('ambulances', 'emergency_bookings.ambulance_id', 'ambulances.id')
    .where(function () {
      this.where('emergency_bookings.driver_id', Number(userId));
      if (profile.ambulance_id) {
        this.orWhere('emergency_bookings.ambulance_id', profile.ambulance_id);
      }
    })
    .select(
      'emergency_bookings.*',
      'hospitals.hospital_name',
      'hospitals.address as hospital_address',
      'hospitals.phone_no as hospital_phone',
      'hospitals.latitude as hospital_lat',
      'hospitals.longitude as hospital_lng',
      'ambulances.vehicle_number',
      'ambulances.type as ambulance_type'
    )
    .orderBy('emergency_bookings.id', 'desc');

  if (statusFilter === 'past') {
    query.whereIn('emergency_bookings.status', ['COMPLETED', 'ADMITTED', 'CANCELLED']);
  } else if (statusFilter === 'active') {
    query.whereNotIn('emergency_bookings.status', ['COMPLETED', 'ADMITTED', 'CANCELLED']);
  }

  return await query;
}

/**
 * Trip lifecycle helpers delegating booking status mutations cleanly to `eme_book`.
 */
async function startTripGps(userId, bookingId) {
  const profile = await requireDriverProfile(userId);
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking || (booking.driver_id !== Number(userId) && booking.ambulance_id !== profile.ambulance_id)) {
    const err = new Error('Forbidden: booking is not assigned to this driver');
    err.statusCode = 403;
    throw err;
  }

  await db('driver_availability')
    .where({ driver_profile_id: profile.id })
    .update({ status: 'ON_TRIP', is_online: true, updated_at: new Date() });

  let updated = booking;
  if (booking.status === 'AMBULANCE_ASSIGNED') {
    const res = await emeBookService.updateBookingStatus(booking.id, 'EN_ROUTE_PICKUP');
    updated = res.booking;
  }

  return {
    booking: updated,
    ambulanceId: booking.ambulance_id || profile.ambulance_id,
    gpsIntervalMs: getDispatchConfig().gpsIntervalMs,
  };
}

async function stopTripGps(userId, bookingId) {
  const profile = await requireDriverProfile(userId);
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking || (booking.driver_id !== Number(userId) && booking.ambulance_id !== profile.ambulance_id)) {
    const err = new Error('Forbidden: booking is not assigned to this driver');
    err.statusCode = 403;
    throw err;
  }

  await db('driver_availability')
    .where({ driver_profile_id: profile.id })
    .update({ status: 'ONLINE', is_online: true, updated_at: new Date() });

  return { stopped: true, driverStatus: 'ONLINE' };
}

async function transitionDriverTripStatus(userId, bookingId, targetStatus) {
  const profile = await requireDriverProfile(userId);
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking || (booking.driver_id !== Number(userId) && booking.ambulance_id !== profile.ambulance_id)) {
    const err = new Error('Forbidden: booking is not assigned to this driver');
    err.statusCode = 403;
    throw err;
  }

  const res = await emeBookService.updateBookingStatus(booking.id, targetStatus);

  if (['ARRIVED_HOSPITAL', 'COMPLETED'].includes(targetStatus)) {
    await db('driver_availability')
      .where({ driver_profile_id: profile.id })
      .update({ status: 'ONLINE', is_online: true, updated_at: new Date() });
  }

  return res;
}

/**
 * Admin: Online drivers overview & recent dispatch offer logs.
 */
async function getAdminDispatchOverview() {
  const [onlineDrivers, dispatchLogs] = await Promise.all([
    db('driver_availability')
      .join('driver_profiles', 'driver_availability.driver_profile_id', 'driver_profiles.id')
      .join('users', 'driver_profiles.user_id', 'users.id')
      .leftJoin('ambulances', 'driver_profiles.ambulance_id', 'ambulances.id')
      .where('driver_availability.is_online', true)
      .select(
        'driver_profiles.id as driver_profile_id',
        'driver_profiles.user_id',
        'driver_profiles.vehicle_type',
        'driver_profiles.vehicle_reg_number',
        'driver_profiles.cancel_count',
        'driver_availability.status',
        'driver_availability.current_lat',
        'driver_availability.current_lng',
        'driver_availability.last_seen_at',
        'users.name as driver_name',
        'users.phone_number as driver_phone',
        'ambulances.vehicle_number'
      )
      .orderBy('driver_availability.last_seen_at', 'desc'),
    db('dispatch_offers')
      .join('driver_profiles', 'dispatch_offers.driver_profile_id', 'driver_profiles.id')
      .join('users', 'driver_profiles.user_id', 'users.id')
      .join('emergency_bookings', 'dispatch_offers.booking_id', 'emergency_bookings.id')
      .select(
        'dispatch_offers.*',
        'users.name as driver_name',
        'driver_profiles.vehicle_reg_number',
        'emergency_bookings.patient_name',
        'emergency_bookings.emergency_type',
        'emergency_bookings.status as booking_status'
      )
      .orderBy('dispatch_offers.id', 'desc')
      .limit(100),
  ]);

  return { onlineDrivers, dispatchLogs };
}

// Subscribe to new bookings from `eme_book` asynchronously via internal EventBus
eventBus.onAsync('booking:requested', async ({ bookingId }) => {
  await dispatchBooking(bookingId);
});

module.exports = {
  getDispatchConfig,
  registerDriver,
  attachDriverDocument,
  getDriverMe,
  updateDriverProfile,
  listPendingDrivers,
  verifyDriverProfile,
  setDriverAvailability,
  recordDriverHeartbeat,
  dispatchBooking,
  getPendingOffersForDriver,
  getOfferDetailForDriver,
  acceptOffer,
  declineOffer,
  driverCancelTrip,
  getDriverTrips,
  startTripGps,
  stopTripGps,
  transitionDriverTripStatus,
  getAdminDispatchOverview,
};
