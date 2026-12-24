/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function(knex) {
  if (!(await knex.schema.hasTable('ambulances'))) {
    await knex.schema.createTable('ambulances',function(table)
    {
      table.increments('id').primary();
      table.string('vehicle_number',20).notNullable();
      table.integer('driver_id').unsigned().references('id').inTable('users').onDelete('SET NULL');
      table.integer('hospital_id').unsigned().references('id').inTable('hospitals').onDelete('SET NULL');
      table.enu('type',['basic','advanced','icu']);
      table.enu('status',['available','busy','maintenance']).defaultTo('available');
      table.decimal('current_latitude',10,7);
      table.decimal('current_longitude',10,7);
      table.timestamp('created_at').defaultTo(knex.fn.now());
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function(knex) {
    await knex.schema.dropTableIfExists('ambulances');
};
