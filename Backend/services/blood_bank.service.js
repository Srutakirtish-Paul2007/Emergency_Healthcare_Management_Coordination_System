const db = require('../connection');

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const INVENTORY_STATUSES = ['AVAILABLE', 'LIMITED_STOCK', 'FEW_STOCK_LEFT', 'EMPTY', 'OUT_OF_STOCK'];
const HOSPITAL_STATUS_OPTIONS = ['AVAILABLE', 'LIMITED_STOCK', 'FEW_STOCK_LEFT', 'EMPTY'];
const BOOKING_STATUSES = ['PENDING', 'APPROVED', 'COMPLETED', 'REJECTED'];

let schemaInitPromise = null;

function normalizeInventoryStatus(rawStatus) {
  const upper = String(rawStatus || 'AVAILABLE').trim().toUpperCase();
  if (upper === 'OUT_OF_STOCK') return 'EMPTY';
  if (HOSPITAL_STATUS_OPTIONS.includes(upper)) return upper;
  return 'AVAILABLE';
}

/**
 * Ensures blood bank tables and columns exist even in hosted environments where
 * migrations were not executed manually on deploy.
 */
async function ensureBloodBankSchema() {
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      if (await db.schema.hasTable('hospitals')) {
        if (!(await db.schema.hasColumn('hospitals', 'is_blood_bank'))) {
          await db.schema.alterTable('hospitals', (table) => {
            table.boolean('is_blood_bank').notNullable().defaultTo(false);
          });
        }
      }

      if (!(await db.schema.hasTable('hospital_blood_inventory'))) {
        await db.schema.createTable('hospital_blood_inventory', (table) => {
          table.increments('id').primary();
          table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
          table.string('blood_group', 10).notNullable();
          table.string('status', 20).notNullable().defaultTo('AVAILABLE');
          table.integer('units_available').notNullable().defaultTo(0);
          table.decimal('price_per_litre', 10, 2).notNullable().defaultTo(0);
          table.timestamps(true, true);

          table.unique(['hospital_id', 'blood_group'], 'uq_hospital_blood_group');
          table.index(['hospital_id'], 'idx_hospital_blood_inventory_hospital_id');
        });
      } else if (!(await db.schema.hasColumn('hospital_blood_inventory', 'price_per_litre'))) {
        await db.schema.alterTable('hospital_blood_inventory', (table) => {
          table.decimal('price_per_litre', 10, 2).notNullable().defaultTo(0);
        });
      }

      if (!(await db.schema.hasTable('blood_bookings'))) {
        await db.schema.createTable('blood_bookings', (table) => {
          table.increments('id').primary();
          table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
          table.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
          table.string('blood_group', 10).notNullable();
          table.string('patient_name', 200).notNullable();
          table.string('contact_person_name', 150).notNullable();
          table.string('contact_person_phone', 30).notNullable();
          table.text('patient_address').notNullable();
          table.text('prescription_photo').notNullable();
          table.string('prescription_mime', 100).nullable();
          table.string('status', 30).notNullable().defaultTo('PENDING');
          table.timestamps(true, true);

          table.index(['hospital_id'], 'idx_blood_bookings_hospital_id');
          table.index(['user_id'], 'idx_blood_bookings_user_id');
          table.index(['status'], 'idx_blood_bookings_status');
        });
      }
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  return schemaInitPromise;
}

async function listBloodCentres() {
  await ensureBloodBankSchema();
  const [hospitals, inventory] = await Promise.all([
    db('hospitals')
      .select('id', 'hospital_name', 'address', 'city', 'phone_no', 'has_emergency_unit', 'is_active', 'is_blood_bank')
      .where({ is_active: true, is_blood_bank: true })
      .orderBy('id', 'asc'),
    db('hospital_blood_inventory')
      .select('id', 'hospital_id', 'blood_group', 'status', 'units_available', 'price_per_litre', 'updated_at')
      .orderBy('blood_group', 'asc'),
  ]);

  const inventoryMap = new Map();
  for (const row of inventory) {
    if (!inventoryMap.has(row.hospital_id)) {
      inventoryMap.set(row.hospital_id, []);
    }
    inventoryMap.get(row.hospital_id).push({
      ...row,
      status: normalizeInventoryStatus(row.status),
      price_per_litre: Number(row.price_per_litre || 0),
    });
  }

  return hospitals.map((h) => ({
    ...h,
    blood_inventory: inventoryMap.get(h.id) || [],
  }));
}

async function setHospitalBloodBankStatus(hospitalId, isBloodBank) {
  await ensureBloodBankSchema();
  const [updated] = await db('hospitals')
    .where({ id: Number(hospitalId) })
    .update({ is_blood_bank: Boolean(isBloodBank), updated_at: db.fn.now() })
    .returning('*');
  return updated || null;
}

/**
 * Admin: configures blood groups and price per litre for a hospital.
 */
async function upsertHospitalBloodInventory(hospitalId, items) {
  await ensureBloodBankSchema();
  return db.transaction(async (trx) => {
    const hospital = await trx('hospitals').where({ id: Number(hospitalId) }).first();
    if (!hospital) {
      const err = new Error('Hospital not found');
      err.statusCode = 404;
      throw err;
    }

    if (!hospital.is_blood_bank && items.length > 0) {
      await trx('hospitals')
        .where({ id: Number(hospitalId) })
        .update({ is_blood_bank: true, updated_at: trx.fn.now() });
    }

    for (const item of items) {
      const bloodGroup = String(item.blood_group || '').trim().toUpperCase();
      if (!BLOOD_GROUPS.includes(bloodGroup)) {
        const err = new Error(`Unsupported blood group: ${item.blood_group}`);
        err.statusCode = 400;
        throw err;
      }

      const status = normalizeInventoryStatus(item.status || 'AVAILABLE');
      const pricePerLitre = Math.max(0, Number(item.price_per_litre ?? 0) || 0);
      const units = status === 'EMPTY'
        ? 0
        : Math.max(0, Number.parseInt(item.units_available ?? 1, 10) || 0);

      const existing = await trx('hospital_blood_inventory')
        .where({ hospital_id: Number(hospitalId), blood_group: bloodGroup })
        .first();

      if (existing) {
        await trx('hospital_blood_inventory')
          .where({ id: existing.id })
          .update({
            status,
            units_available: units,
            price_per_litre: pricePerLitre,
            updated_at: trx.fn.now(),
          });
      } else {
        await trx('hospital_blood_inventory').insert({
          hospital_id: Number(hospitalId),
          blood_group: bloodGroup,
          status,
          units_available: units,
          price_per_litre: pricePerLitre,
        });
      }
    }

    return trx('hospital_blood_inventory')
      .where({ hospital_id: Number(hospitalId) })
      .orderBy('blood_group', 'asc');
  });
}

/**
 * Hospital Dashboard: only updates stock status of blood groups configured by Admin.
 */
async function updateHospitalBloodGroupStatus(hospitalId, bloodGroup, status) {
  await ensureBloodBankSchema();
  const normalizedGroup = String(bloodGroup || '').trim().toUpperCase();
  if (!BLOOD_GROUPS.includes(normalizedGroup)) {
    const err = new Error(`Unsupported blood group: ${bloodGroup}`);
    err.statusCode = 400;
    throw err;
  }

  const normalizedStatus = normalizeInventoryStatus(status);
  const existing = await db('hospital_blood_inventory')
    .where({ hospital_id: Number(hospitalId), blood_group: normalizedGroup })
    .first();

  if (!existing) {
    const err = new Error(`Blood group ${normalizedGroup} is not configured by Admin for this hospital`);
    err.statusCode = 404;
    throw err;
  }

  const [updated] = await db('hospital_blood_inventory')
    .where({ id: existing.id })
    .update({
      status: normalizedStatus,
      updated_at: db.fn.now(),
    })
    .returning('*');

  return updated;
}

async function removeHospitalBloodGroup(hospitalId, bloodGroup) {
  await ensureBloodBankSchema();
  const normalized = String(bloodGroup || '').trim().toUpperCase();
  const deleted = await db('hospital_blood_inventory')
    .where({ hospital_id: Number(hospitalId), blood_group: normalized })
    .del();
  return deleted > 0;
}

function extractMimeFromPhoto(photo) {
  if (typeof photo !== 'string') return null;
  const match = photo.match(/^data:([^;]+);base64,/i);
  return match ? match[1] : null;
}

async function createBloodBooking(userId, payload) {
  await ensureBloodBankSchema();
  const hospital = await db('hospitals').where({ id: Number(payload.hospital_id) }).first();
  if (!hospital || !hospital.is_blood_bank) {
    const err = new Error('Selected hospital is not a registered blood donation centre');
    err.statusCode = 404;
    throw err;
  }

  const bloodGroup = String(payload.blood_group || '').trim().toUpperCase();
  if (!BLOOD_GROUPS.includes(bloodGroup)) {
    const err = new Error('Invalid blood group selected');
    err.statusCode = 400;
    throw err;
  }

  if (payload.confirm_blood_group) {
    const confirmedGroup = String(payload.confirm_blood_group).trim().toUpperCase();
    if (confirmedGroup !== bloodGroup) {
      const err = new Error('Blood group confirmation does not match the selected blood group');
      err.statusCode = 400;
      throw err;
    }
  }

  const invEntry = await db('hospital_blood_inventory')
    .where({ hospital_id: hospital.id, blood_group: bloodGroup })
    .first();

  if (!invEntry) {
    const err = new Error(`Blood group ${bloodGroup} is not offered at ${hospital.hospital_name}`);
    err.statusCode = 400;
    throw err;
  }

  const currentStatus = normalizeInventoryStatus(invEntry.status);
  if (currentStatus === 'EMPTY') {
    const err = new Error(`Blood group ${bloodGroup} is currently Empty at ${hospital.hospital_name}`);
    err.statusCode = 400;
    throw err;
  }

  const mime = extractMimeFromPhoto(payload.prescription_photo);

  const [created] = await db('blood_bookings')
    .insert({
      hospital_id: hospital.id,
      user_id: userId ? Number(userId) : null,
      blood_group: bloodGroup,
      patient_name: payload.patient_name,
      contact_person_name: payload.contact_person_name,
      contact_person_phone: payload.contact_person_phone,
      patient_address: payload.patient_address,
      prescription_photo: payload.prescription_photo,
      prescription_mime: mime,
      status: 'PENDING',
    })
    .returning('*');

  return {
    ...created,
    hospital_name: hospital.hospital_name,
    hospital_city: hospital.city,
    hospital_phone: hospital.phone_no,
  };
}

async function listBloodBookings({ hospitalId = null, userId = null } = {}) {
  await ensureBloodBankSchema();
  const query = db('blood_bookings')
    .leftJoin('hospitals', 'blood_bookings.hospital_id', 'hospitals.id')
    .leftJoin('users', 'blood_bookings.user_id', 'users.id')
    .select(
      'blood_bookings.*',
      'hospitals.hospital_name',
      'hospitals.city as hospital_city',
      'hospitals.phone_no as hospital_phone',
      'hospitals.address as hospital_address',
      'users.name as booked_by_name',
      'users.email as booked_by_email'
    )
    .orderBy('blood_bookings.id', 'desc');

  if (hospitalId) {
    query.where('blood_bookings.hospital_id', Number(hospitalId));
  }
  if (userId) {
    query.where('blood_bookings.user_id', Number(userId));
  }

  return query;
}

async function updateBloodBookingStatus(bookingId, status) {
  await ensureBloodBankSchema();
  const normalized = String(status || '').trim().toUpperCase();
  if (!BOOKING_STATUSES.includes(normalized)) {
    const err = new Error('Invalid blood booking status');
    err.statusCode = 400;
    throw err;
  }

  const [updated] = await db('blood_bookings')
    .where({ id: Number(bookingId) })
    .update({ status: normalized, updated_at: db.fn.now() })
    .returning('*');

  return updated || null;
}

async function deleteBloodBookingById(bookingId) {
  await ensureBloodBankSchema();
  const existing = await db('blood_bookings').where({ id: Number(bookingId) }).first();
  if (!existing) return null;
  await db('blood_bookings').where({ id: Number(bookingId) }).del();
  return existing;
}

async function getBookingPrescription(bookingId) {
  await ensureBloodBankSchema();
  return db('blood_bookings')
    .where({ id: Number(bookingId) })
    .select('id', 'prescription_photo', 'prescription_mime')
    .first();
}

module.exports = {
  BLOOD_GROUPS,
  INVENTORY_STATUSES,
  HOSPITAL_STATUS_OPTIONS,
  BOOKING_STATUSES,
  normalizeInventoryStatus,
  ensureBloodBankSchema,
  listBloodCentres,
  setHospitalBloodBankStatus,
  upsertHospitalBloodInventory,
  updateHospitalBloodGroupStatus,
  removeHospitalBloodGroup,
  createBloodBooking,
  listBloodBookings,
  updateBloodBookingStatus,
  deleteBloodBookingById,
  getBookingPrescription,
};
