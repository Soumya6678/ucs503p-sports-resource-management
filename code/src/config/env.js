'use strict';

const path = require('path');
// ENV_FILE (e.g. ENV_FILE=.env.neon) loads extra settings first, so they win over .env.
if (process.env.ENV_FILE) {
  require('dotenv').config({ path: path.resolve(__dirname, '../..', process.env.ENV_FILE), quiet: true });
}
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const isTest = process.env.NODE_ENV === 'test';

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name} (see .env.example)`);
  }
  return value;
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isTest,
  port: Number(process.env.PORT || 3000),
  // A hosted database (e.g. Neon) gives a connection URL; it takes precedence and uses SSL.
  // The direct (unpooled) URL is preferred: this server keeps its own pool and sets the session
  // time zone, which Neon's PgBouncer pooler (transaction mode) would not keep.
  databaseUrl: isTest
    ? process.env.DATABASE_URL_TEST || ''
    : process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: isTest
      ? process.env.DB_NAME_TEST || 'sports_rms_test'
      : process.env.DB_NAME || 'sports_rms',
  },
  jwt: {
    get accessSecret() {
      return required('JWT_ACCESS_SECRET');
    },
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '1h',
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS || 7),
  },
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 10),
  timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
  allowedEmailDomain: (process.env.ALLOWED_EMAIL_DOMAIN || 'thapar.edu').toLowerCase(),
  seedDefaultPassword: process.env.SEED_DEFAULT_PASSWORD || 'Password@123',
  // Comma-separated list of browser origins allowed by CORS; '*' allows any (fine for mobile apps).
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean),
  rateLimit: {
    loginMaxFailures: Number(process.env.LOGIN_MAX_FAILURES || 10),
    loginWindowMinutes: Number(process.env.LOGIN_WINDOW_MINUTES || 15),
    registerMaxPerHour: Number(process.env.REGISTER_MAX_PER_HOUR || 20),
  },
};

/** Refuses to start in production with a weak or example JWT secret. */
function assertProductionSafe() {
  if (env.nodeEnv !== 'production') return;
  const secret = env.jwt.accessSecret;
  if (secret.length < 32 || /change_me/i.test(secret)) {
    throw new Error('JWT_ACCESS_SECRET must be a random string of at least 32 characters in production');
  }
}
env.assertProductionSafe = assertProductionSafe;

module.exports = env;
