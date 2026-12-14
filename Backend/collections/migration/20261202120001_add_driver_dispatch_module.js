/**
 * Additive & reversible migration for Rapido-style Ambulance Driver Dispatch System.
 * Preserves all existing OPD and IPD/Emergency tables intact.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  // 1. Additively extend `emergency_bookings` with driver_id and pickup_otp
  const hasDriverId = await knex.schema.hasColumn('emergency_bookings', 'driver_id');
  const hasPickupOtp = await knex.schema.hasColumn('emergency_bookings', 'pickup_otp');
  if (!hasDriverId || !hasPickupOtp) {
    await knex.schema.alterTable('emergency_bookings', (table) => {
      if (!hasDriverId) {
        table.integer('driver_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
      }
      if (!hasPickupOtp) {
        table.string('pickup_otp', 10).nullable();
      }
    });
  }
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_emergency_bookings_driver_id ON emergency_bookings (driver_id)');

  // 2. Create `driver_profiles`
  if (!(await knex.schema.hasTable('driver_profiles'))) {
    await knex.schema.createTable('driver_profiles', (table) => {
      table.increments('id').primary();
      table.integer('user_id').unsigned().notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
      table.string('license_number', 80).notNullable();
      table.date('license_expiry').notNullable();
      table.string('vehicle_type', 30).notNullable(); // BASIC | ADVANCED | ICU
      table.string('vehicle_reg_number', 40).notNullable();
      table.integer('ambulance_id').unsigned().nullable().references('id').inTable('ambulances').onDelete('SET NULL');
      table.string('verification_status', 30).notNullable().defaultTo('PENDING'); // PENDING | VERIFIED | REJECTED
      table.integer('verified_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
      table.timestamp('verified_at').nullable();
      table.text('rejection_note').nullable();
      table.text('photo_url').nullable();
      table.integer('cancel_count').notNullable().defaultTo(0);
      table.timestamps(true, true);

      table.index(['verification_status'], 'idx_driver_profiles_verification_status');
    });
  }

  // 3. Create `driver_documents`
  if (!(await knex.schema.hasTable('driver_documents'))) {
    await knex.schema.createTable('driver_documents', (table) => {
      table.increments('id').primary();
      table.integer('driver_profile_id').unsigned().notNullable().references('id').inTable('driver_profiles').onDelete('CASCADE');
      table.string('doc_type', 40).notNullable(); // LICENSE | RC | INSURANCE | ID_PROOF
      table.text('file_url').notNullable();
      table.timestamp('uploaded_at').defaultTo(knex.fn.now());

      table.index(['driver_profile_id'], 'idx_driver_documents_profile_id');
    });
  }

  // 4. Create `driver_availability`
  if (!(await knex.schema.hasTable('driver_availability'))) {
    await knex.schema.createTable('driver_availability', (table) => {
      table.increments('id').primary();
      table.integer('driver_profile_id').unsigned().notNullable().unique().references('id').inTable('driver_profiles').onDelete('CASCADE');
      table.boolean('is_online').notNullable().defaultTo(false);
      table.string('status', 30).notNullable().defaultTo('OFFLINE'); // OFFLINE | ONLINE | ON_TRIP
      table.decimal('current_lat', 10, 7).nullable();
      table.decimal('current_lng', 10, 7).nullable();
      table.timestamp('last_seen_at').nullable();
      table.timestamp('updated_at').defaultTo(knex.fn.now());

      table.index(['is_online', 'last_seen_at'], 'idx_driver_availability_online_seen');
    });
  }

  // 5. Create `dispatch_offers`
  if (!(await knex.schema.hasTable('dispatch_offers'))) {
    await knex.schema.createTable('dispatch_offers', (table) => {
      table.increments('id').primary();
      table.integer('booking_id').unsigned().notNullable().references('id').inTable('emergency_bookings').onDelete('CASCADE');
      table.integer('driver_profile_id').unsigned().notNullable().references('id').inTable('driver_profiles').onDelete('CASCADE');
      table.decimal('distance_km', 8, 2).nullable();
      table.string('status', 30).notNullable().defaultTo('PENDING'); // PENDING | ACCEPTED | DECLINED | EXPIRED | CANCELLED
      table.text('decline_reason').nullable();
      table.timestamp('offered_at').defaultTo(knex.fn.now());
      table.timestamp('responded_at').nullable();
      table.timestamp('expires_at').notNullable();

      table.unique(['booking_id', 'driver_profile_id'], 'uq_dispatch_offers_booking_driver');
      table.index(['booking_id', 'status'], 'idx_dispatch_offers_booking_status');
      table.index(['driver_profile_id', 'status'], 'idx_dispatch_offers_driver_status');
      table.index(['expires_at'], 'idx_dispatch_offers_expires_at');
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('dispatch_offers');
  await knex.schema.dropTableIfExists('driver_availability');
  await knex.schema.dropTableIfExists('driver_documents');
  await knex.schema.dropTableIfExists('driver_profiles');

  const hasDriverId = await knex.schema.hasColumn('emergency_bookings', 'driver_id');
  const hasPickupOtp = await knex.schema.hasColumn('emergency_bookings', 'pickup_otp');
  if (hasDriverId || hasPickupOtp) {
    await knex.schema.alterTable('emergency_bookings', (table) => {
      if (hasDriverId) table.dropColumn('driver_id');
      if (hasPickupOtp) table.dropColumn('pickup_otp');
    });
  }
};
