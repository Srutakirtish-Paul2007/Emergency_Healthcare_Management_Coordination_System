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

const getDevelopmentConnection = () => {
  if (!process.env.DB_HOST && process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL };
  }
  return {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  };
};

const getProductionConnection = () => {
  if (process.env.DATABASE_URL && (!process.env.DB_HOST || process.env.DB_HOST === 'localhost')) {
    return {
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }, // most hosted PostgreSQL services require SSL
    };
  }
  return {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { rejectUnauthorized: false }, // most hosted PostgreSQL services require SSL
  };
};

const variable = {
  development: {
    ...base,
    connection: getDevelopmentConnection(),
  },

  production: {
    ...base,
    pool: { min: 0, max: 10 },
    connection: getProductionConnection(),
  },
};

module.exports=variable;