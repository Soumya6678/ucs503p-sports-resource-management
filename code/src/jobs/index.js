'use strict';

// Scheduled background jobs (node-cron, business time zone).
// Each job calls an idempotent service function, so running one twice, or late, is harmless.
// The same functions also run whenever related records are read, so the API never shows stale state
// even if a job is delayed; the jobs make sure notifications go out on time.

const cron = require('node-cron');
const env = require('../config/env');
const housekeeping = require('../services/housekeepingService');
const { dispatchPush } = require('../notifications/notificationCenter');

const JOBS = [
  { name: 'expire-equipment-requests', schedule: '*/10 * * * *', run: () => housekeeping.expireEquipmentRequests() },
  { name: 'expire-team-invitations', schedule: '*/10 * * * *', run: () => housekeeping.expireInvitations() },
  { name: 'close-due-auditions', schedule: '*/5 * * * *', run: () => housekeeping.closeDueAuditions() },
  { name: 'mark-overdue-equipment', schedule: '*/15 * * * *', run: () => housekeeping.markOverdueIssues() },
  { name: 'overdue-reminders', schedule: '0 9 * * *', run: () => housekeeping.sendOverdueReminders() },
  { name: 'complete-past-bookings', schedule: '30 * * * *', run: () => housekeeping.completePastBookings() },
  { name: 'dispatch-push', schedule: '* * * * *', run: () => dispatchPush() },
];

/** Runs one job by name (also used by `npm run jobs:run -- <name>` and tests). */
async function runJob(name) {
  const job = JOBS.find((j) => j.name === name);
  if (!job) throw new Error(`Unknown job ${name}. Known: ${JOBS.map((j) => j.name).join(', ')}`);
  return job.run();
}

function startJobs({ log = console.log } = {}) {
  const tasks = JOBS.map((job) => cron.schedule(job.schedule, async () => {
    try {
      const result = await job.run();
      const changed = typeof result === 'number' ? result : result && result.attempted;
      if (changed) log(`[job] ${job.name}: ${JSON.stringify(result)}`);
    } catch (err) {
      console.error(`[job] ${job.name} failed:`, err.message);
    }
  }, { timezone: env.timezone, name: job.name, noOverlap: true }));
  log(`[jobs] ${tasks.length} scheduled jobs started (${env.timezone})`);
  return { stop: () => tasks.forEach((t) => t.stop()) };
}

module.exports = { JOBS, runJob, startJobs };
