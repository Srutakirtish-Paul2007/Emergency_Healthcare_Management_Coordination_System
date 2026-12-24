/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function(knex) {
  if (!(await knex.schema.hasTable('doctors'))) {
    await knex.schema.createTable('doctors',function(table)
    {
      table.increments('id').primary();
      table.integer('user_id').unsigned().notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
      table.integer('hospital_id').unsigned().notNullable().references('id').inTable('hospitals').onDelete('RESTRICT');
      table.string('specialization',100).notNullable();
      table.boolean('is_available').defaultTo(true);
      table.string('doctors_name',300).notNullable();
      table.string('fees',4).notNullable();
      table.integer('no_of_patients_booked');
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function(knex) {
  await knex.schema.dropTableIfExists('doctors');
};
