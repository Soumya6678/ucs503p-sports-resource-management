'use strict';

const crypto = require('crypto');

/** A random, URL-safe opaque token (used for refresh tokens). */
function randomToken(bytes = 48) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex digest – refresh tokens are stored only as hashes. */
function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

module.exports = { randomToken, sha256 };
