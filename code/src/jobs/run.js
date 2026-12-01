'use strict';

// Run a scheduled job once by hand:  npm run jobs:run -- overdue-reminders
const { runJob, JOBS } = require('./index');
const { pool } = require('../config/db');

const name = process.argv[2];
if (!name) {
  console.log(`Usage: npm run jobs:run -- <job>\nJobs: ${JOBS.map((j) => j.name).join(', ')}`);
  process.exit(1);
}
runJob(name)
  .then((result) => console.log(`✔ ${name}:`, JSON.stringify(result)))
  .catch((err) => { console.error(`✖ ${err.message}`); process.exitCode = 1; })
  .finally(() => pool.end());
