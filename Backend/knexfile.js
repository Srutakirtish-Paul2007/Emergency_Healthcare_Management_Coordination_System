const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const base = {
  client: 'pg',
  migrations: {
    tableName: 'knex_migrations',
    directory: './collections/migration',
  },
  pool: { min: 2, max: 10 },
};

const variable = {
  development: {
    ...base,
    connection: {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    },
  },

  production: {
    ...base,
    connection: {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl: { rejectUnauthorized: false },   // most hosted PostgreSQL services require SSL
    },
  },
};

module.exports=variable;