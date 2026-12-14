/**
 * Additive & reversible migration for IPD + Emergency module.
 * Does NOT drop, rename, or alter existing OPD tables destructively.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Additively extend existing `ambulances` table with optional GPS telemetry fields
  const hasSpeed = await knex.schema.hasColumn('ambulances', 'speed');
  const hasHeading = await knex.schema.hasColumn('ambulances', 'heading');
  const hasLastLocationAt = await knex.schema.hasColumn('ambulances', 'last_location_at');

  if (!hasSpeed || !hasHeading || !hasLastLocationAt) {
    await knex.schema.alterTable('ambulances', (table) => {
      if (!hasSpeed) table.decimal('speed', 8, 2).nullable();
      if (!hasHeading) table.decimal('heading', 6, 2).nullable();
      if (!hasLastLocationAt) table.timestamp('last_location_at').nullable();
    });
  }

  // Add helpful indexes to existing ambulances if absent
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_ambulances_hospital_id ON ambulances (hospital_id)');
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_ambulances_status ON ambulances (status)');

  // 2. Create `beds` table linked to existing `hospitals`
  if (!(await knex.schema.hasTable('beds'))) {
    await knex.schema.createTable('beds', (table) => {
      table.increments('id').primary();
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
      table.string('bed_type', 30).notNullable(); // GENERAL | ICU | EMERGENCY | OXYGEN
      table.integer('ward_id').unsigned().nullable();
      table.integer('total_count').notNullable().defaultTo(0);
      table.integer('available_count').notNullable().defaultTo(0);
      table.integer('reserved_count').notNullable().defaultTo(0);
      table.integer('occupied_count').notNullable().defaultTo(0);
      table.string('status', 30).notNullable().defaultTo('AVAILABLE'); // AVAILABLE | RESERVED | OCCUPIED | MAINTENANCE
      table.timestamps(true, true);

      table.unique(['hospital_id', 'bed_type']);
      table.index(['hospital_id'], 'idx_beds_hospital_id');
      table.index(['status'], 'idx_beds_status');
    });
  }

  // 3. Create `emergency_bookings` table linked to `patients`, `users`, `hospitals`, `ambulances`
  if (!(await knex.schema.hasTable('emergency_bookings'))) {
    await knex.schema.createTable('emergency_bookings', (table) => {
      table.increments('id').primary();
      table.integer('patient_id').unsigned().nullable().references('id').inTable('patients').onDelete('SET NULL');
      table.integer('created_by_user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
      table.string('patient_name', 200).notNullable();
      table.integer('age').nullable();
      table.string('gender', 20).nullable();
      table.string('contact_phone', 30).notNullable();
      table.string('emergency_type', 100).notNullable();
      table.text('symptoms').nullable();
      table.text('pickup_address').notNullable();
      table.decimal('pickup_lat', 10, 7).nullable();
      table.decimal('pickup_lng', 10, 7).nullable();
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
      table.string('bed_type', 30).notNullable(); // GENERAL | ICU | EMERGENCY | OXYGEN
      table.integer('ambulance_id').unsigned().nullable().references('id').inTable('ambulances').onDelete('SET NULL');
      table.string('ambulance_type_requested', 30).nullable();
      table.string('status', 40).notNullable().defaultTo('REQUESTED');
      table.text('notes').nullable();
      table.timestamps(true, true);

      table.index(['hospital_id'], 'idx_emergency_bookings_hospital_id');
      table.index(['ambulance_id'], 'idx_emergency_bookings_ambulance_id');
      table.index(['status'], 'idx_emergency_bookings_status');
      table.index(['patient_id'], 'idx_emergency_bookings_patient_id');
    });
  }

  // 4. Create `bed_reservations` table
  if (!(await knex.schema.hasTable('bed_reservations'))) {
    await knex.schema.createTable('bed_reservations', (table) => {
      table.increments('id').primary();
      table.integer('booking_id').unsigned().notNullable().references('id').inTable('emergency_bookings').onDelete('CASCADE');
      table.integer('bed_id').unsigned().nullable().references('id').inTable('beds').onDelete('SET NULL');
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
      table.string('bed_type', 30).notNullable();
      table.integer('quantity').notNullable().defaultTo(1);
      table.string('status', 30).notNullable().defaultTo('RESERVED'); // RESERVED | OCCUPIED | RELEASED | CANCELLED
      table.timestamp('reserved_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());

      table.index(['booking_id'], 'idx_bed_reservations_booking_id');
      table.index(['hospital_id'], 'idx_bed_reservations_hospital_id');
      table.index(['status'], 'idx_bed_reservations_status');
    });
  }

  // 5. Create `gps_locations` table
  if (!(await knex.schema.hasTable('gps_locations'))) {
    await knex.schema.createTable('gps_locations', (table) => {
      table.increments('id').primary();
      table.integer('ambulance_id').unsigned().notNullable().references('id').inTable('ambulances').onDelete('CASCADE');
      table.integer('booking_id').unsigned().nullable().references('id').inTable('emergency_bookings').onDelete('SET NULL');
      table.decimal('lat', 10, 7).notNullable();
      table.decimal('lng', 10, 7).notNullable();
      table.decimal('speed', 8, 2).nullable();
      table.decimal('heading', 6, 2).nullable();
      table.timestamp('timestamp').defaultTo(knex.fn.now());

      table.index(['ambulance_id'], 'idx_gps_locations_ambulance_id');
      table.index(['booking_id'], 'idx_gps_locations_booking_id');
      table.index(['timestamp'], 'idx_gps_locations_timestamp');
    });
  }

  // 6. Create `ipd_admissions` table bridging emergency bookings & OPD referrals to existing `patients`
  if (!(await knex.schema.hasTable('ipd_admissions'))) {
    await knex.schema.createTable('ipd_admissions', (table) => {
      table.increments('id').primary();
      table.integer('booking_id').unsigned().nullable().references('id').inTable('emergency_bookings').onDelete('SET NULL');
      table.integer('patient_id').unsigned().notNullable().references('id').inTable('patients').onDelete('CASCADE');
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
      table.integer('bed_id').unsigned().notNullable().references('id').inTable('beds').onDelete('RESTRICT');
      table.integer('attending_doctor_id').unsigned().nullable().references('id').inTable('doctors').onDelete('SET NULL');
      table.string('admission_source', 30).notNullable().defaultTo('EMERGENCY'); // EMERGENCY | OPD_REFERRAL | DIRECT
      table.timestamp('admitted_at').defaultTo(knex.fn.now());
      table.timestamp('discharged_at').nullable();
      table.string('status', 30).notNullable().defaultTo('ADMITTED'); // ADMITTED | DISCHARGED | TRANSFERRED
      table.text('notes').nullable();

      table.index(['booking_id'], 'idx_ipd_admissions_booking_id');
      table.index(['patient_id'], 'idx_ipd_admissions_patient_id');
      table.index(['hospital_id'], 'idx_ipd_admissions_hospital_id');
      table.index(['status'], 'idx_ipd_admissions_status');
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('ipd_admissions');
  await knex.schema.dropTableIfExists('gps_locations');
  await knex.schema.dropTableIfExists('bed_reservations');
  await knex.schema.dropTableIfExists('emergency_bookings');
  await knex.schema.dropTableIfExists('beds');

  const hasSpeed = await knex.schema.hasColumn('ambulances', 'speed');
  const hasHeading = await knex.schema.hasColumn('ambulances', 'heading');
  const hasLastLocationAt = await knex.schema.hasColumn('ambulances', 'last_location_at');

  if (hasSpeed || hasHeading || hasLastLocationAt) {
    await knex.schema.alterTable('ambulances', (table) => {
      if (hasSpeed) table.dropColumn('speed');
      if (hasHeading) table.dropColumn('heading');
      if (hasLastLocationAt) table.dropColumn('last_location_at');
    });
  }
};
