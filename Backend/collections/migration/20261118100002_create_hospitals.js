/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function(knex) {
  if (!(await knex.schema.hasTable('hospitals'))) {
    await knex.schema.createTable('hospitals',function(table)
    {
      table.increments('id').primary();
      table.string('hospital_name',150).notNullable();
      table.text('address').notNullable();
      table.string('city',100).notNullable();
      table.string('phone_no',15).notNullable();
      table.decimal('latitude',10,7).notNullable();
      table.decimal('longitude',10,7).notNullable();
      table.bigint('total_beds').defaultTo(0).notNullable();
      table.mediumint('available_beds').defaultTo(0).notNullable();
      //table.boolean('icu_beds_available').defaultTo(true);
      table.mediumint('icu_beds_available').defaultTo(1);
      table.boolean('has_emergency_unit').defaultTo(true)
      table.boolean('is_active').defaultTo(true);
      table.timestamps(true,true);
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function(knex) {
  await knex.schema.dropTableIfExists('hospitals');
};
