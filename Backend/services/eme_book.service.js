const db = require('../connection');
const { haversineDistanceKm } = require('../utils/geo');
const { emitBookingUpdate, emitToBooking, emitToDriver } = require('../socket');
const eventBus = require('../utils/eventBus');

const BED_TYPES = ['GENERAL', 'ICU', 'EMERGENCY', 'OXYGEN'];
const BED_STATUSES = ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE'];
const BOOKING_STATUSES = [
  'REQUESTED',
  'AMBULANCE_ASSIGNED',
  'EN_ROUTE_PICKUP',
  'ARRIVED_PICKUP',
  'EN_ROUTE_HOSPITAL',
  'ARRIVED_HOSPITAL',
  'ADMITTED',
  'COMPLETED',
  'CANCELLED',
];
const IPD_STATUSES = ['ADMITTED', 'DISCHARGED', 'TRANSFERRED'];

function normalizeGenderForPatients(gender) {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'male' || g === 'female') return g;
  return 'others';
}

function estimateDobFromAge(age) {
  const numAge = Number(age);
  const year = Number.isFinite(numAge) && numAge > 0 && numAge < 130
    ? new Date().getFullYear() - Math.floor(numAge)
    : 2000;
  return new Date(`${year}-01-01`);
}

function computeBedPoolStatus(bed) {
  if (bed.status === 'MAINTENANCE') return 'MAINTENANCE';
  if (Number(bed.available_count) > 0) return 'AVAILABLE';
  if (Number(bed.reserved_count) > 0) return 'RESERVED';
  return 'OCCUPIED';
}

/**
 * List existing hospitals enriched with live IPD/Emergency bed counts and distance.
 */
async function listHospitalsWithBeds({ lat, lng, bedType, available }) {
  const hospitals = await db('hospitals')
    .where({ is_active: true })
    .orderBy('id', 'asc');

  const bedQuery = db('beds').orderBy('id', 'asc');
  if (bedType) {
    bedQuery.where('bed_type', String(bedType).toUpperCase());
  }
  const allBeds = await bedQuery;

  const bedsByHospital = new Map();
  for (const bed of allBeds) {
    if (!bedsByHospital.has(bed.hospital_id)) {
      bedsByHospital.set(bed.hospital_id, []);
    }
    bedsByHospital.get(bed.hospital_id).push(bed);
  }

  const enriched = hospitals.map((h) => {
    const beds = bedsByHospital.get(h.id) || [];
    const totalAvailable = beds.reduce((sum, b) => sum + Number(b.available_count || 0), 0);
    const totalReserved = beds.reduce((sum, b) => sum + Number(b.reserved_count || 0), 0);
    const totalOccupied = beds.reduce((sum, b) => sum + Number(b.occupied_count || 0), 0);
    const distanceKm =
      lat != null && lng != null
        ? haversineDistanceKm(lat, lng, h.latitude, h.longitude)
        : null;

    return {
      ...h,
      distanceKm,
      beds,
      bedSummary: {
        totalAvailable,
        totalReserved,
        totalOccupied,
      },
    };
  });

  const filterAvailableOnly = available === true || available === 'true';
  const filtered = enriched.filter((h) => {
    if (!filterAvailableOnly) return true;
    if (bedType) {
      const target = h.beds.find((b) => b.bed_type === String(bedType).toUpperCase());
      return target && target.status !== 'MAINTENANCE' && Number(target.available_count) > 0;
    }
    return h.bedSummary.totalAvailable > 0;
  });

  if (lat != null && lng != null) {
    filtered.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
  }

  return filtered;
}

/**
 * Query live bed availability by optional hospitalId and bedType.
 */
async function getBedAvailability({ hospitalId, bedType }) {
  const query = db('beds')
    .leftJoin('hospitals', 'beds.hospital_id', 'hospitals.id')
    .select(
      'beds.*',
      'hospitals.hospital_name',
      'hospitals.city',
      'hospitals.phone_no'
    )
    .orderBy('beds.hospital_id', 'asc')
    .orderBy('beds.id', 'asc');

  if (hospitalId) {
    query.where('beds.hospital_id', Number(hospitalId));
  }
  if (bedType) {
    query.where('beds.bed_type', String(bedType).toUpperCase());
  }

  return await query;
}

/**
 * Check if a specific quantity of beds is available for a hospital and bedType.
 */
async function checkBedAvailability({ hospitalId, bedType, quantity = 1 }) {
  const bed = await db('beds')
    .where({
      hospital_id: Number(hospitalId),
      bed_type: String(bedType).toUpperCase(),
    })
    .first();

  if (!bed) {
    return {
      available: false,
      reason: 'Requested bed type not configured at this hospital',
      requestedQuantity: Number(quantity),
      bed: null,
    };
  }

  const available =
    bed.status !== 'MAINTENANCE' && Number(bed.available_count) >= Number(quantity);

  return {
    available,
    reason: available ? 'Beds available' : `Only ${bed.available_count} bed(s) available (status: ${bed.status})`,
    requestedQuantity: Number(quantity),
    bed,
  };
}

/**
 * Update a bed pool's counts or maintenance status from Hospital IPD Desk.
 */
async function updateBedPool(bedId, updates) {
  const updated = await db.transaction(async (trx) => {
    const bed = await trx('beds').where({ id: Number(bedId) }).forUpdate().first();
    if (!bed) {
      const err = new Error('Bed record not found');
      err.statusCode = 404;
      throw err;
    }

    const totalCount = updates.total_count != null ? Number(updates.total_count) : bed.total_count;
    const availableCount = updates.available_count != null ? Number(updates.available_count) : bed.available_count;
    const occupiedCount = updates.occupied_count != null ? Number(updates.occupied_count) : bed.occupied_count;
    const status = updates.status
      ? String(updates.status).toUpperCase()
      : computeBedPoolStatus({ ...bed, available_count: availableCount });

    const [row] = await trx('beds')
      .where({ id: bed.id })
      .update({
        total_count: Math.max(totalCount, availableCount + Number(bed.reserved_count) + occupiedCount),
        available_count: Math.max(0, availableCount),
        occupied_count: Math.max(0, occupiedCount),
        status,
        updated_at: new Date(),
      })
      .returning('*');

    return row;
  });

  emitBookingUpdate(null, updated.hospital_id, {
    type: 'bed_availability_updated',
    hospitalId: updated.hospital_id,
    bed: updated,
  });

  return updated;
}

/**
 * Create an emergency booking + reserve bed + optionally assign an available ambulance
 * inside an ACID PostgreSQL transaction with SELECT ... FOR UPDATE row locking.
 */
async function createEmergencyBooking(payload, actorUser) {
  const normalizedBedType = String(payload.bedType).toUpperCase();
  const normalizedAmbType = payload.ambulanceType ? String(payload.ambulanceType).toLowerCase() : null;
  const quantity = 1;

  const result = await db.transaction(async (trx) => {
    // 1. Verify hospital exists
    const hospital = await trx('hospitals').where({ id: Number(payload.hospitalId) }).first();
    if (!hospital) {
      const err = new Error('Selected hospital not found');
      err.statusCode = 404;
      throw err;
    }

    // 2. Lock the bed row with SELECT ... FOR UPDATE to prevent double-booking
    const bed = await trx('beds')
      .where({
        hospital_id: hospital.id,
        bed_type: normalizedBedType,
      })
      .forUpdate()
      .first();

    if (!bed) {
      const err = new Error(`No ${normalizedBedType} bed pool configured at ${hospital.hospital_name}`);
      err.statusCode = 404;
      throw err;
    }

    if (bed.status === 'MAINTENANCE') {
      const err = new Error(`${normalizedBedType} beds at ${hospital.hospital_name} are currently under maintenance`);
      err.statusCode = 409;
      throw err;
    }

    if (Number(bed.available_count) < quantity) {
      const err = new Error(`No ${normalizedBedType} beds available at ${hospital.hospital_name}`);
      err.statusCode = 409;
      throw err;
    }

    // 3. Atomically decrement available_count and increment reserved_count
    const nextAvailable = Number(bed.available_count) - quantity;
    const nextReserved = Number(bed.reserved_count) + quantity;
    const [updatedBed] = await trx('beds')
      .where({ id: bed.id })
      .update({
        available_count: nextAvailable,
        reserved_count: nextReserved,
        status: nextAvailable === 0 ? 'RESERVED' : 'AVAILABLE',
        updated_at: new Date(),
      })
      .returning('*');

    // Keep summary fields on existing `hospitals` table roughly aligned for legacy views
    await trx('hospitals')
      .where({ id: hospital.id })
      .update({
        available_beds: trx.raw('GREATEST(COALESCE(available_beds, 0) - 1, 0)'),
        ...(normalizedBedType === 'ICU'
          ? { icu_beds_available: trx.raw('GREATEST(COALESCE(icu_beds_available, 0) - 1, 0)') }
          : {}),
        updated_at: new Date(),
      });

    // 4. Resolve optional existing patient
    let linkedPatientId = payload.patientId ? Number(payload.patientId) : null;
    if (linkedPatientId) {
      const existingPatient = await trx('patients').where({ id: linkedPatientId }).first();
      if (!existingPatient) {
        const err = new Error('Provided patient_id does not exist');
        err.statusCode = 404;
        throw err;
      }
    } else if (actorUser?.id) {
      const selfPatient = await trx('patients')
        .where({ user_id: actorUser.id })
        .orderBy('id', 'desc')
        .first();
      if (selfPatient && payload.linkSelfPatient) {
        linkedPatientId = selfPatient.id;
      }
    }

    // 5. Create emergency booking row in REQUESTED state (dispatched asynchronously via eventBus -> drv_dispatch)
    const pickupOtp = String(Math.floor(1000 + Math.random() * 9000));
    const [booking] = await trx('emergency_bookings')
      .insert({
        patient_id: linkedPatientId,
        created_by_user_id: actorUser?.id || null,
        patient_name: payload.patientName,
        age: payload.age ?? null,
        gender: payload.gender || null,
        contact_phone: payload.contactPhone,
        emergency_type: payload.emergencyType,
        symptoms: payload.symptoms || null,
        pickup_address: payload.pickupAddress,
        pickup_lat: payload.pickupLat ?? hospital.latitude ?? null,
        pickup_lng: payload.pickupLng ?? hospital.longitude ?? null,
        hospital_id: hospital.id,
        bed_type: normalizedBedType,
        ambulance_id: null,
        driver_id: null,
        pickup_otp: pickupOtp,
        ambulance_type_requested: normalizedAmbType ? normalizedAmbType.toUpperCase() : null,
        status: 'REQUESTED',
        notes: payload.notes || null,
      })
      .returning('*');

    // 6. Create bed_reservations row
    const [reservation] = await trx('bed_reservations')
      .insert({
        booking_id: booking.id,
        bed_id: updatedBed.id,
        hospital_id: hospital.id,
        bed_type: normalizedBedType,
        quantity,
        status: 'RESERVED',
      })
      .returning('*');

    return {
      booking,
      reservation,
      bed: updatedBed,
      hospital,
      ambulance: null,
    };
  });

  emitBookingUpdate(result.booking.id, result.hospital.id, {
    type: 'emergency_booking_created',
    bookingId: result.booking.id,
    hospitalId: result.hospital.id,
    status: result.booking.status,
    bed: result.bed,
  });

  if (payload.requestAmbulance !== false) {
    await eventBus.emitAsync('booking:requested', { bookingId: result.booking.id });
  }

  return getBookingById(result.booking.id, actorUser);
}

/**
 * Hydrate full booking details (hospital, ambulance, assigned driver, bed reservation, IPD admission, latest GPS snapshot).
 */
async function getBookingById(bookingId, actorUser = null) {
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking) {
    const err = new Error('Emergency booking not found');
    err.statusCode = 404;
    throw err;
  }

  // Enforce patient privacy: patients can only view their own booking
  const actorRole = String(actorUser?.role || '').toLowerCase();
  if (actorUser && (actorRole === 'user' || actorRole === 'patient')) {
    let owns = booking.created_by_user_id === actorUser.id;
    if (!owns && booking.patient_id) {
      const pat = await db('patients').where({ id: booking.patient_id }).first();
      if (pat && (pat.user_id === actorUser.id || pat.created_by === actorUser.id)) {
        owns = true;
      }
    }
    if (!owns) {
      const err = new Error('Forbidden: you can only view your own emergency bookings');
      err.statusCode = 403;
      throw err;
    }
  }

  const [hospital, reservation, admission] = await Promise.all([
    db('hospitals').where({ id: booking.hospital_id }).first(),
    db('bed_reservations').where({ booking_id: booking.id }).orderBy('id', 'desc').first(),
    db('ipd_admissions').where({ booking_id: booking.id }).orderBy('id', 'desc').first(),
  ]);

  let ambulance = null;
  let assignedDriver = null;
  let latestGps = null;

  if (booking.ambulance_id) {
    ambulance = await db('ambulances')
      .leftJoin('users', 'ambulances.driver_id', 'users.id')
      .where('ambulances.id', booking.ambulance_id)
      .select(
        'ambulances.*',
        'users.name as driver_name',
        'users.phone_number as driver_phone',
        'users.email as driver_email'
      )
      .first();

    latestGps = await db('gps_locations')
      .where({ ambulance_id: booking.ambulance_id })
      .orderBy('timestamp', 'desc')
      .orderBy('id', 'desc')
      .first();
  }

  const driverUserId = booking.driver_id || ambulance?.driver_id;
  if (driverUserId) {
    const [drvUser, drvProf] = await Promise.all([
      db('users').where({ id: driverUserId }).select('id', 'name', 'phone_number').first(),
      db('driver_profiles').where({ user_id: driverUserId }).first(),
    ]);
    if (drvUser || drvProf) {
      assignedDriver = {
        userId: drvUser?.id || driverUserId,
        name: drvUser?.name || ambulance?.driver_name || 'Assigned Driver',
        phone: drvUser?.phone_number || ambulance?.driver_phone || null,
        photoUrl: drvProf?.photo_url || null,
        vehicleNumber: drvProf?.vehicle_reg_number || ambulance?.vehicle_number || null,
        vehicleType: drvProf?.vehicle_type || (ambulance?.type ? String(ambulance.type).toUpperCase() : null),
        pickupOtp: booking.pickup_otp || null,
      };
    }
  }

  return {
    booking,
    hospital,
    ambulance,
    assignedDriver,
    reservation,
    admission: admission || null,
    latestGps: latestGps
      ? {
          lat: Number(latestGps.lat),
          lng: Number(latestGps.lng),
          speed: latestGps.speed != null ? Number(latestGps.speed) : null,
          heading: latestGps.heading != null ? Number(latestGps.heading) : null,
          timestamp: latestGps.timestamp,
        }
      : ambulance && ambulance.current_latitude != null
      ? {
          lat: Number(ambulance.current_latitude),
          lng: Number(ambulance.current_longitude),
          speed: ambulance.speed != null ? Number(ambulance.speed) : null,
          heading: ambulance.heading != null ? Number(ambulance.heading) : null,
          timestamp: ambulance.last_location_at || ambulance.created_at,
        }
      : null,
  };
}

/**
 * List bookings scoped by caller role (patient/user, driver, hospital/admin).
 */
async function listBookingsForUser(user, filters = {}) {
  const role = String(user?.role || '').toLowerCase();
  const query = db('emergency_bookings')
    .leftJoin('hospitals', 'emergency_bookings.hospital_id', 'hospitals.id')
    .leftJoin('ambulances', 'emergency_bookings.ambulance_id', 'ambulances.id')
    .leftJoin('users as drivers', 'ambulances.driver_id', 'drivers.id')
    .select(
      'emergency_bookings.*',
      'hospitals.hospital_name',
      'hospitals.phone_no as hospital_phone',
      'hospitals.latitude as hospital_lat',
      'hospitals.longitude as hospital_lng',
      'ambulances.vehicle_number',
      'ambulances.type as ambulance_type',
      'ambulances.current_latitude as ambulance_lat',
      'ambulances.current_longitude as ambulance_lng',
      'drivers.name as driver_name',
      'drivers.phone_number as driver_phone'
    )
    .orderBy('emergency_bookings.id', 'desc');

  if (role === 'user' || role === 'patient') {
    query.where('emergency_bookings.created_by_user_id', user.id);
  } else if (role === 'driver') {
    const myAmbulances = await db('ambulances').where({ driver_id: user.id }).select('id');
    const ambIds = myAmbulances.map((a) => a.id);
    if (ambIds.length > 0) {
      query.whereIn('emergency_bookings.ambulance_id', ambIds);
    } else {
      // Fallback: if driver user isn't yet linked to a specific ambulance, return active unassigned/all so demo works
      query.whereNotIn('emergency_bookings.status', ['CANCELLED']);
    }
  } else if (filters.hospitalId) {
    query.where('emergency_bookings.hospital_id', Number(filters.hospitalId));
  }

  if (filters.status) {
    query.where('emergency_bookings.status', String(filters.status).toUpperCase());
  }

  const bookings = await query;
  let driverAmbulances = [];
  if (role === 'driver' || role === 'admin') {
    driverAmbulances =
      role === 'driver'
        ? await db('ambulances').where({ driver_id: user.id }).orderBy('id', 'asc')
        : await db('ambulances').orderBy('id', 'asc');
    if (role === 'driver' && driverAmbulances.length === 0) {
      driverAmbulances = await db('ambulances').orderBy('id', 'asc');
    }
  }

  return { bookings, ambulances: driverAmbulances };
}

/**
 * Update emergency booking status; releases reserved bed/ambulance cleanly on CANCELLED or COMPLETED.
 */
async function updateBookingStatus(bookingId, statusInput, notes) {
  const nextStatus = String(statusInput).toUpperCase();
  if (!BOOKING_STATUSES.includes(nextStatus)) {
    const err = new Error(`Invalid booking status: ${nextStatus}`);
    err.statusCode = 400;
    throw err;
  }

  const updated = await db.transaction(async (trx) => {
    const booking = await trx('emergency_bookings').where({ id: Number(bookingId) }).forUpdate().first();
    if (!booking) {
      const err = new Error('Emergency booking not found');
      err.statusCode = 404;
      throw err;
    }

    if (booking.status === 'ADMITTED' && nextStatus === 'CANCELLED') {
      const err = new Error('Cannot cancel a booking that has already been admitted to IPD');
      err.statusCode = 409;
      throw err;
    }

    const [saved] = await trx('emergency_bookings')
      .where({ id: booking.id })
      .update({
        status: nextStatus,
        ...(notes != null ? { notes } : {}),
        updated_at: new Date(),
      })
      .returning('*');

    // Release bed reservation if booking is cancelled
    if (nextStatus === 'CANCELLED') {
      const reservation = await trx('bed_reservations')
        .where({ booking_id: booking.id, status: 'RESERVED' })
        .forUpdate()
        .first();

      if (reservation) {
        await trx('bed_reservations')
          .where({ id: reservation.id })
          .update({ status: 'CANCELLED', updated_at: new Date() });

        if (reservation.bed_id) {
          const bed = await trx('beds').where({ id: reservation.bed_id }).forUpdate().first();
          if (bed) {
            const avail = Number(bed.available_count) + Number(reservation.quantity);
            const resv = Math.max(0, Number(bed.reserved_count) - Number(reservation.quantity));
            await trx('beds')
              .where({ id: bed.id })
              .update({
                available_count: avail,
                reserved_count: resv,
                status: bed.status === 'MAINTENANCE' ? 'MAINTENANCE' : avail > 0 ? 'AVAILABLE' : 'RESERVED',
                updated_at: new Date(),
              });
          }
        }
      }
    }

    // Free ambulance when booking is completed, cancelled, or arrived at hospital
    if (
      booking.ambulance_id &&
      ['CANCELLED', 'COMPLETED', 'ARRIVED_HOSPITAL'].includes(nextStatus)
    ) {
      await trx('ambulances')
        .where({ id: booking.ambulance_id })
        .update({ status: 'available' });
    }

    return saved;
  });

  emitBookingUpdate(updated.id, updated.hospital_id, {
    type: 'emergency_status_updated',
    bookingId: updated.id,
    hospitalId: updated.hospital_id,
    status: updated.status,
  });

  return getBookingById(updated.id);
}

/**
 * Hospital IPD / Emergency Desk view of incoming bookings, reserved beds, and bed pools.
 */
async function getHospitalIncomingDashboard(hospitalId) {
  const hId = Number(hospitalId);
  const hospital = await db('hospitals').where({ id: hId }).first();
  if (!hospital) {
    const err = new Error('Hospital not found');
    err.statusCode = 404;
    throw err;
  }

  const [incomingBookings, reservations, beds] = await Promise.all([
    db('emergency_bookings')
      .leftJoin('ambulances', 'emergency_bookings.ambulance_id', 'ambulances.id')
      .leftJoin('users as drivers', 'ambulances.driver_id', 'drivers.id')
      .where('emergency_bookings.hospital_id', hId)
      .whereNot('emergency_bookings.status', 'CANCELLED')
      .select(
        'emergency_bookings.*',
        'ambulances.vehicle_number',
        'ambulances.type as ambulance_type',
        'ambulances.current_latitude as ambulance_lat',
        'ambulances.current_longitude as ambulance_lng',
        'drivers.name as driver_name',
        'drivers.phone_number as driver_phone'
      )
      .orderBy('emergency_bookings.id', 'desc'),
    db('bed_reservations')
      .leftJoin('emergency_bookings', 'bed_reservations.booking_id', 'emergency_bookings.id')
      .where('bed_reservations.hospital_id', hId)
      .select(
        'bed_reservations.*',
        'emergency_bookings.patient_name',
        'emergency_bookings.emergency_type',
        'emergency_bookings.status as booking_status'
      )
      .orderBy('bed_reservations.id', 'desc'),
    db('beds').where({ hospital_id: hId }).orderBy('id', 'asc'),
  ]);

  return {
    hospital,
    incomingBookings,
    reservations,
    beds,
  };
}

/**
 * Convert an emergency booking into an IPD admission inside a PostgreSQL transaction:
 * - Reuses existing `patients` row if linked, otherwise creates one in `patients`.
 * - Moves reserved bed to OCCUPIED.
 * - Creates `ipd_admissions` row and marks booking `ADMITTED`.
 */
async function admitBookingToIpd(bookingId, { notes, attendingDoctorId } = {}, actorUser) {
  const result = await db.transaction(async (trx) => {
    const booking = await trx('emergency_bookings')
      .where({ id: Number(bookingId) })
      .forUpdate()
      .first();

    if (!booking) {
      const err = new Error('Emergency booking not found');
      err.statusCode = 404;
      throw err;
    }

    if (booking.status === 'ADMITTED') {
      const err = new Error('This emergency booking has already been admitted to IPD');
      err.statusCode = 409;
      throw err;
    }

    if (booking.status === 'CANCELLED') {
      const err = new Error('Cannot admit a cancelled emergency booking');
      err.statusCode = 409;
      throw err;
    }

    // 1. Reuse existing patient or create a new record in existing `patients` table
    let patientId = booking.patient_id;
    if (!patientId) {
      const fallbackCreatorId =
        booking.created_by_user_id ||
        actorUser?.id ||
        (await trx('users').select('id').orderBy('id', 'asc').first())?.id;

      const [newPatient] = await trx('patients')
        .insert({
          patient_name: booking.patient_name,
          user_id: null,
          created_by: fallbackCreatorId,
          date_of_birth: estimateDobFromAge(booking.age),
          gender: normalizeGenderForPatients(booking.gender),
          blood_group: null,
          allergies: null,
          medical_conditions: `${booking.emergency_type}${booking.symptoms ? `: ${booking.symptoms}` : ''}`,
          emergency_contact_name: booking.patient_name,
          emergency_contact_phone: booking.contact_phone,
          address: booking.pickup_address,
          hospital_id: booking.hospital_id,
          queue_status: 'admitted',
        })
        .returning('*');

      patientId = newPatient.id;
    } else {
      await trx('patients')
        .where({ id: patientId })
        .update({ hospital_id: booking.hospital_id });
    }

    // 2. Lock bed reservation & bed pool, move RESERVED -> OCCUPIED
    const reservation = await trx('bed_reservations')
      .where({ booking_id: booking.id })
      .forUpdate()
      .first();

    const bed = await trx('beds')
      .where(
        reservation?.bed_id
          ? { id: reservation.bed_id }
          : { hospital_id: booking.hospital_id, bed_type: booking.bed_type }
      )
      .forUpdate()
      .first();

    if (!bed) {
      const err = new Error('Target bed pool not found for admission');
      err.statusCode = 404;
      throw err;
    }

    const qty = reservation ? Number(reservation.quantity || 1) : 1;
    let nextAvail = Number(bed.available_count);
    let nextReserved = Number(bed.reserved_count);
    const nextOccupied = Number(bed.occupied_count) + qty;

    if (reservation && reservation.status === 'RESERVED') {
      nextReserved = Math.max(0, nextReserved - qty);
      await trx('bed_reservations')
        .where({ id: reservation.id })
        .update({ status: 'OCCUPIED', updated_at: new Date() });
    } else {
      if (nextAvail < qty) {
        const err = new Error('No available bed remaining to admit this patient');
        err.statusCode = 409;
        throw err;
      }
      nextAvail -= qty;
    }

    const [updatedBed] = await trx('beds')
      .where({ id: bed.id })
      .update({
        available_count: nextAvail,
        reserved_count: nextReserved,
        occupied_count: nextOccupied,
        status: nextAvail === 0 ? (nextReserved > 0 ? 'RESERVED' : 'OCCUPIED') : 'AVAILABLE',
        updated_at: new Date(),
      })
      .returning('*');

    // 3. Create IPD admission record
    const [admission] = await trx('ipd_admissions')
      .insert({
        booking_id: booking.id,
        patient_id: patientId,
        hospital_id: booking.hospital_id,
        bed_id: updatedBed.id,
        attending_doctor_id: attendingDoctorId ? Number(attendingDoctorId) : null,
        admission_source: 'EMERGENCY',
        admitted_at: new Date(),
        status: 'ADMITTED',
        notes: notes || booking.notes || `Pre-arrival admission: ${booking.emergency_type}`,
      })
      .returning('*');

    // 4. Mark booking ADMITTED & link patient_id
    const [updatedBooking] = await trx('emergency_bookings')
      .where({ id: booking.id })
      .update({
        status: 'ADMITTED',
        patient_id: patientId,
        updated_at: new Date(),
      })
      .returning('*');

    // 5. Ensure assigned ambulance is returned to available pool
    if (booking.ambulance_id) {
      await trx('ambulances')
        .where({ id: booking.ambulance_id })
        .update({ status: 'available' });
    }

    return {
      admission,
      booking: updatedBooking,
      bed: updatedBed,
      patientId,
    };
  });

  emitBookingUpdate(result.booking.id, result.booking.hospital_id, {
    type: 'emergency_admitted_to_ipd',
    bookingId: result.booking.id,
    hospitalId: result.booking.hospital_id,
    admission: result.admission,
    bed: result.bed,
  });

  return result;
}

/**
 * List IPD admissions from both Emergency arrivals and OPD referrals.
 */
async function listIpdAdmissions({ hospitalId, status } = {}) {
  const query = db('ipd_admissions')
    .leftJoin('patients', 'ipd_admissions.patient_id', 'patients.id')
    .leftJoin('hospitals', 'ipd_admissions.hospital_id', 'hospitals.id')
    .leftJoin('beds', 'ipd_admissions.bed_id', 'beds.id')
    .leftJoin('doctors', 'ipd_admissions.attending_doctor_id', 'doctors.id')
    .leftJoin('emergency_bookings', 'ipd_admissions.booking_id', 'emergency_bookings.id')
    .select(
      'ipd_admissions.*',
      'patients.patient_name',
      'patients.gender',
      'patients.blood_group',
      'patients.emergency_contact_phone',
      'hospitals.hospital_name',
      'beds.bed_type',
      'doctors.doctors_name as attending_doctor_name',
      'emergency_bookings.emergency_type'
    )
    .orderBy('ipd_admissions.id', 'desc');

  if (hospitalId) {
    query.where('ipd_admissions.hospital_id', Number(hospitalId));
  }
  if (status) {
    query.where('ipd_admissions.status', String(status).toUpperCase());
  }

  return await query;
}

/**
 * Admit an existing OPD patient directly or via OPD referral into IPD.
 */
async function createDirectIpdAdmission({ patientId, hospitalId, bedType, attendingDoctorId, notes }) {
  const normalizedBedType = String(bedType).toUpperCase();

  const admission = await db.transaction(async (trx) => {
    const patient = await trx('patients').where({ id: Number(patientId) }).first();
    if (!patient) {
      const err = new Error('Patient not found');
      err.statusCode = 404;
      throw err;
    }

    const bed = await trx('beds')
      .where({ hospital_id: Number(hospitalId), bed_type: normalizedBedType })
      .forUpdate()
      .first();

    if (!bed || bed.status === 'MAINTENANCE' || Number(bed.available_count) < 1) {
      const err = new Error(`No ${normalizedBedType} bed available for IPD admission`);
      err.statusCode = 409;
      throw err;
    }

    const nextAvail = Number(bed.available_count) - 1;
    const nextOcc = Number(bed.occupied_count) + 1;
    await trx('beds')
      .where({ id: bed.id })
      .update({
        available_count: nextAvail,
        occupied_count: nextOcc,
        status: nextAvail === 0 ? 'OCCUPIED' : 'AVAILABLE',
        updated_at: new Date(),
      });

    const [row] = await trx('ipd_admissions')
      .insert({
        booking_id: null,
        patient_id: patient.id,
        hospital_id: Number(hospitalId),
        bed_id: bed.id,
        attending_doctor_id: attendingDoctorId ? Number(attendingDoctorId) : patient.doctor_id || null,
        admission_source: 'OPD_REFERRAL',
        admitted_at: new Date(),
        status: 'ADMITTED',
        notes: notes || 'Admitted via OPD referral',
      })
      .returning('*');

    return row;
  });

  emitBookingUpdate(null, admission.hospital_id, {
    type: 'ipd_admission_created',
    hospitalId: admission.hospital_id,
    admission,
  });

  return admission;
}

/**
 * Discharge or transfer an admitted IPD patient and free the occupied bed.
 */
async function updateIpdAdmissionStatus(admissionId, statusInput, notes) {
  const nextStatus = String(statusInput).toUpperCase();
  if (!IPD_STATUSES.includes(nextStatus)) {
    const err = new Error(`Invalid IPD status: ${nextStatus}`);
    err.statusCode = 400;
    throw err;
  }

  const updated = await db.transaction(async (trx) => {
    const admission = await trx('ipd_admissions')
      .where({ id: Number(admissionId) })
      .forUpdate()
      .first();

    if (!admission) {
      const err = new Error('IPD admission not found');
      err.statusCode = 404;
      throw err;
    }

    const wasAdmitted = admission.status === 'ADMITTED';
    const releasingBed = wasAdmitted && (nextStatus === 'DISCHARGED' || nextStatus === 'TRANSFERRED');

    const [row] = await trx('ipd_admissions')
      .where({ id: admission.id })
      .update({
        status: nextStatus,
        ...(releasingBed ? { discharged_at: new Date() } : {}),
        ...(notes != null ? { notes } : {}),
      })
      .returning('*');

    if (releasingBed) {
      const bed = await trx('beds').where({ id: admission.bed_id }).forUpdate().first();
      if (bed) {
        const nextAvail = Number(bed.available_count) + 1;
        const nextOcc = Math.max(0, Number(bed.occupied_count) - 1);
        await trx('beds')
          .where({ id: bed.id })
          .update({
            available_count: nextAvail,
            occupied_count: nextOcc,
            status: bed.status === 'MAINTENANCE' ? 'MAINTENANCE' : 'AVAILABLE',
            updated_at: new Date(),
          });
      }
    }

    return row;
  });

  emitBookingUpdate(updated.booking_id, updated.hospital_id, {
    type: 'ipd_admission_updated',
    hospitalId: updated.hospital_id,
    admission: updated,
  });

  return updated;
}

/**
 * Update live pickup coordinates of an active emergency booking (as the booking person moves)
 * and broadcast `patient_location_updated` to booking room, assigned driver, and pending offer drivers.
 */
async function updateBookingPickupLocation(bookingId, { pickupLat, pickupLng, pickupAddress }, actorUser) {
  const booking = await db('emergency_bookings').where({ id: Number(bookingId) }).first();
  if (!booking) {
    const err = new Error('Emergency booking not found');
    err.statusCode = 404;
    throw err;
  }

  const actorRole = String(actorUser?.role || '').toLowerCase();
  if (actorUser && (actorRole === 'user' || actorRole === 'patient')) {
    let owns = booking.created_by_user_id === actorUser.id;
    if (!owns && booking.patient_id) {
      const pat = await db('patients').where({ id: booking.patient_id }).first();
      if (pat && (pat.user_id === actorUser.id || pat.created_by === actorUser.id)) {
        owns = true;
      }
    }
    if (!owns) {
      const err = new Error('Forbidden: you can only update your own booking pickup location');
      err.statusCode = 403;
      throw err;
    }
  }

  if (['ADMITTED', 'COMPLETED', 'CANCELLED'].includes(booking.status)) {
    const err = new Error(`Cannot update pickup location for booking in ${booking.status} status`);
    err.statusCode = 409;
    throw err;
  }

  const now = new Date();
  const [updated] = await db('emergency_bookings')
    .where({ id: booking.id })
    .update({
      pickup_lat: pickupLat,
      pickup_lng: pickupLng,
      ...(pickupAddress ? { pickup_address: pickupAddress } : {}),
      updated_at: now,
    })
    .returning('*');

  const payload = {
    bookingId: updated.id,
    pickupLat: Number(updated.pickup_lat),
    pickupLng: Number(updated.pickup_lng),
    pickupAddress: updated.pickup_address,
    timestamp: now.toISOString(),
  };

  emitToBooking(updated.id, 'patient_location_updated', payload);

  if (updated.driver_id) {
    emitToDriver(updated.driver_id, 'patient_location_updated', payload);
  } else if (updated.ambulance_id) {
    const amb = await db('ambulances').where({ id: updated.ambulance_id }).select('driver_id').first();
    if (amb?.driver_id) {
      emitToDriver(amb.driver_id, 'patient_location_updated', payload);
    }
  }

  // Also update any drivers holding an active PENDING offer for this booking
  const pendingDrivers = await db('dispatch_offers')
    .join('driver_profiles', 'dispatch_offers.driver_profile_id', 'driver_profiles.id')
    .where({ 'dispatch_offers.booking_id': updated.id, 'dispatch_offers.status': 'PENDING' })
    .select('driver_profiles.user_id');

  for (const row of pendingDrivers) {
    if (row.user_id) {
      emitToDriver(row.user_id, 'patient_location_updated', payload);
    }
  }

  return payload;
}

module.exports = {
  BED_TYPES,
  BED_STATUSES,
  BOOKING_STATUSES,
  IPD_STATUSES,
  listHospitalsWithBeds,
  getBedAvailability,
  checkBedAvailability,
  updateBedPool,
  createEmergencyBooking,
  getBookingById,
  listBookingsForUser,
  updateBookingStatus,
  updateBookingPickupLocation,
  getHospitalIncomingDashboard,
  admitBookingToIpd,
  listIpdAdmissions,
  createDirectIpdAdmission,
  updateIpdAdmissionStatus,
};
