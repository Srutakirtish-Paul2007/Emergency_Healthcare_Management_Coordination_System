/**
 * Additive & reversible migration for Blood Bank Inventory & Blood Donation Bookings.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  if (!(await knex.schema.hasTable('hospital_blood_inventory'))) {
    await knex.schema.createTable('hospital_blood_inventory', (table) => {
      table.increments('id').primary();
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('CASCADE');
      table.string('blood_group', 10).notNullable(); // A+, A-, B+, B-, AB+, AB-, O+, O-
      table.string('status', 20).notNullable().defaultTo('AVAILABLE'); // AVAILABLE | OUT_OF_STOCK
      table.integer('units_available').notNullable().defaultTo(0);
      table.timestamps(true, true);

      table.unique(['hospital_id', 'blood_group'], 'uq_hospital_blood_group');
      table.index(['hospital_id'], 'idx_hospital_blood_inventory_hospital_id');
    });
  }

  if (!(await knex.schema.hasTable('blood_bookings'))) {
    await knex.schema.createTable('blood_bookings', (table) => {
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
      table.string('status', 30).notNullable().defaultTo('PENDING'); // PENDING | APPROVED | COMPLETED | REJECTED
      table.timestamps(true, true);

      table.index(['hospital_id'], 'idx_blood_bookings_hospital_id');
      table.index(['user_id'], 'idx_blood_bookings_user_id');
      table.index(['status'], 'idx_blood_bookings_status');
    });
  }
};

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('blood_bookings');
  await knex.schema.dropTableIfExists('hospital_blood_inventory');
};
