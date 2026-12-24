/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function(knex) {
  if (!(await knex.schema.hasTable('patients'))) {
    await knex.schema.createTable('patients',function(table)
    {
      table.increments('id').primary();
      table.string('patient_name',200).notNullable();
      table.integer('user_id').unsigned().nullable().unique().references('id').inTable('users').onDelete('SET NULL');
      table.integer('created_by').unsigned().notNullable().references('id').inTable('users').onDelete('RESTRICT');
      table.date('date_of_birth').notNullable();
      table.enu('gender',['male','female','others']).notNullable();
      table.enu('blood_group',['A+','A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable();
      table.text('allergies');
      table.text('medical_conditions');
      table.string('emergency_contact_name',100).notNullable();
      table.string('emergency_contact_phone',15).notNullable();
      table.text('address').notNullable();
      table.integer('doctors_id').unsigned().notNullable().references('id').inTable('users').onDelete('SET NULL');
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals');
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function(knex) {
   await knex.schema.dropTableIfExists('patients');
};
