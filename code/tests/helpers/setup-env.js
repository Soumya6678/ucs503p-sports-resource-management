'use strict';

// Runs before every test file: point everything at the test database
// and use a cheap bcrypt cost so tests stay fast.
process.env.NODE_ENV = 'test';
process.env.BCRYPT_ROUNDS = '4';
// The suites register many accounts from 127.0.0.1; security.test.js sets low limits itself.
if (!process.env.REGISTER_MAX_PER_HOUR) process.env.REGISTER_MAX_PER_HOUR = '1000';
