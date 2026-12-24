/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up =async function(knex) {
  if (!(await knex.schema.hasTable('emergency_requests'))) {
    await knex.schema.createTable('emergency_requests',function(table)
    {
      table.increments('id');
      table.integer('patient_id').unsigned().notNullable().references('id').inTable('patients').onDelete('RESTRICT');
      table.integer('ambulance_id').unsigned().references('id').inTable('ambulances').onDelete('SET NULL');
      table.integer('hospital_id').unsigned().references('id').inTable('hospitals').onDelete('SET NULL');
      table.enum('emergency_type',['accident','cardiac','stroke','burn','others']).notNullable();
      table.enum('severity',['low','medium','high','critical']).notNullable();
      table.text('description');
      table.text('pickup_address').notNullable();
      table.decimal('pickup_latitude',10,7).notNullable();
      table.decimal('pickup_longitude',10,7).notNullable();
      table.enum('status',['pending','assigned','en_route','picked_up','admitted','completed','cancelled']).defaultTo('pending');
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function(knex) {
  await knex.schema.dropTableIfExists('emergency_requests');
};
