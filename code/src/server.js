'use strict';

const env = require('./config/env');
const { pool } = require('./config/db');
const { createApp } = require('./app');
const { startJobs } = require('./jobs');

async function start() {
  // Fail fast on bad configuration.
  void env.jwt.accessSecret;
  env.assertProductionSafe();
  await pool.query('SELECT 1');

  const server = createApp().listen(env.port, () => {
    console.log(`Sports RMS API listening on http://localhost:${env.port}/api (${env.nodeEnv}, db: ${env.db.database})`);
  });
  const jobs = process.env.JOBS_ENABLED === 'false' ? null : startJobs();

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down`);
    if (jobs) jobs.stop();
    server.close(() => pool.end().finally(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start:', err.message);
  process.exit(1);
});
