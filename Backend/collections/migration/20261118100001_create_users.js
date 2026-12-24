/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function(knex) {
  if (!(await knex.schema.hasTable('users'))) {
    await knex.schema.createTable('users', function (table) {
      table.increments('id').primary();
      table.string('name',100).notNullable();
      table.string('email',150).notNullable().unique();
      table.string('phone_number',15).notNullable().unique();
      table.string('password_hash').notNullable();
      table.enu('role',['user','doctor','driver','admin','hospital']).defaultTo('user');
      table.boolean('is_active').defaultTo(true);
      table.timestamps(true,true);
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down =async function(knex) {
  await knex.schema.dropTableIfExists('users');
};
