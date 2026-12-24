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

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const isLocalHost = (host) => LOCAL_HOSTS.has(String(host || '').trim().toLowerCase());

const isLocalConnectionString = (connectionString) => {
  try {
    return isLocalHost(new URL(connectionString).hostname);
  } catch {
    return false;
  }
};

/**
 * Prefer DATABASE_URL whenever set so hosted environments (e.g. Render + Neon)
 * cannot be silently overridden by a stale DB_HOST variable.
 */
const buildConnection = (requireRemoteSsl) => {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (connectionString) {
    const useSsl = !isLocalConnectionString(connectionString);
    return useSsl
      ? { connectionString, ssl: { rejectUnauthorized: false } }
      : { connectionString };
  }

  const host = process.env.DB_HOST;
  const baseConnection = {
    host,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  };

  if (requireRemoteSsl || (host && !isLocalHost(host))) {
    return { ...baseConnection, ssl: { rejectUnauthorized: false } };
  }

  return baseConnection;
};

const variable = {
  development: {
    ...base,
    connection: buildConnection(false),
  },

  production: {
    ...base,
    pool: { min: 0, max: 10 },
    connection: buildConnection(true),
  },
};

module.exports=variable;