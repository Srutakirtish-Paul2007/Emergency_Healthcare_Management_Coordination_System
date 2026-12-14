const knex = require('knex');
const config = require('./knexfile');

const env = process.env.NODE_ENV || 'development';
const dbs = knex(config[env] || config.development);

module.exports = dbs;