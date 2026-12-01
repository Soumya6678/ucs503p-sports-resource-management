'use strict';

/**
 * Push delivery interface. The in-app notification (PostgreSQL row) is the source of truth;
 * a push is only an extra delivery attempt.
 *
 * A provider implements:  async send({ userIds, title, message, data }) -> { sent: [userId], failed: [userId] }
 *
 * The default NoopPushProvider sends nothing and reports nothing as sent, so recipients keep
 * push_status = 'NOT_SENT'. Plug Firebase Cloud Messaging in later by implementing the same
 * method and registering it with setPushProvider().
 */
class NoopPushProvider {
  // eslint-disable-next-line no-unused-vars
  async send({ userIds }) {
    return { sent: [], failed: [] };
  }
}

let provider = new NoopPushProvider();

function setPushProvider(p) {
  provider = p;
}

function getPushProvider() {
  return provider;
}

module.exports = { NoopPushProvider, setPushProvider, getPushProvider };
