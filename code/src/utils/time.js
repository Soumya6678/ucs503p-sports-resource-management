'use strict';

// Helpers for the business time zone (Asia/Kolkata). Dates are 'YYYY-MM-DD', times 'HH:mm'.
const env = require('../config/env');

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: env.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: env.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Local calendar date of an instant, e.g. '2026-11-28'. */
function localDate(at = new Date()) {
  return dateFmt.format(at);
}

/** Local wall-clock time of an instant, e.g. '21:30'. */
function localTime(at = new Date()) {
  return timeFmt.format(at);
}

/** 'YYYY-MM-DD' + n days (calendar arithmetic, no time zone involved). */
function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 'HH:mm' → minutes since midnight. */
function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** minutes since midnight → 'HH:mm'. */
function fromMinutes(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

module.exports = { localDate, localTime, addDays, toMinutes, fromMinutes };
