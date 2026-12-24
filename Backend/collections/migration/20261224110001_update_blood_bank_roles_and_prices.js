/**
 * Adds `is_blood_bank` to `hospitals` and `price_per_litre` to `hospital_blood_inventory`.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  if (await knex.schema.hasTable('hospitals')) {
    const hasIsBloodBank = await knex.schema.hasColumn('hospitals', 'is_blood_bank');
    if (!hasIsBloodBank) {
      await knex.schema.alterTable('hospitals', (table) => {
        table.boolean('is_blood_bank').notNullable().defaultTo(false);
      });
    }
  }

  if (await knex.schema.hasTable('hospital_blood_inventory')) {
    const hasPricePerLitre = await knex.schema.hasColumn('hospital_blood_inventory', 'price_per_litre');
    if (!hasPricePerLitre) {
      await knex.schema.alterTable('hospital_blood_inventory', (table) => {
        table.decimal('price_per_litre', 10, 2).notNullable().defaultTo(0);
      });
    }
  }
};

exports.down = async function (knex) {
  if (await knex.schema.hasTable('hospital_blood_inventory')) {
    const hasPricePerLitre = await knex.schema.hasColumn('hospital_blood_inventory', 'price_per_litre');
    if (hasPricePerLitre) {
      await knex.schema.alterTable('hospital_blood_inventory', (table) => {
        table.dropColumn('price_per_litre');
      });
    }
  }

  if (await knex.schema.hasTable('hospitals')) {
    const hasIsBloodBank = await knex.schema.hasColumn('hospitals', 'is_blood_bank');
    if (hasIsBloodBank) {
      await knex.schema.alterTable('hospitals', (table) => {
        table.dropColumn('is_blood_bank');
      });
    }
  }
};
