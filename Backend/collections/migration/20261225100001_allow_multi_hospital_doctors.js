/**
 * Allows a doctor (user_id) to be assigned to multiple hospitals by replacing
 * the single-column unique constraint on `doctors.user_id` with a composite
 * unique constraint on `(user_id, hospital_id)`.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  if (!(await knex.schema.hasTable('doctors'))) return;

  // Drop any single-column unique constraint on doctors(user_id)
  const res = await knex.raw(`
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE t.relname = 'doctors'
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'user_id'
  `);

  for (const row of res.rows || []) {
    await knex.raw(`ALTER TABLE doctors DROP CONSTRAINT IF EXISTS "${row.conname}"`);
  }

  await knex.raw('DROP INDEX IF EXISTS doctors_user_id_unique');
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_doctors_user_hospital ON doctors (user_id, hospital_id)'
  );
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  if (!(await knex.schema.hasTable('doctors'))) return;
  await knex.raw('DROP INDEX IF EXISTS uq_doctors_user_hospital');
};
