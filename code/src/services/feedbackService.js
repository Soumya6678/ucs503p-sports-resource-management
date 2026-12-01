'use strict';

// Feedback, suggestions and complaints. Users see only their own; Sports Officer / Admin see all and respond.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const repo = require('../repositories/feedbackRepository');
const userRepo = require('../repositories/userRepository');
const audit = require('./auditService');
const { notify } = require('../notifications/notificationService');

async function submit(user, input, meta = {}) {
  const id = await db.withTransaction(async (client) => {
    const fId = await repo.insert(client, {
      userId: user.user_id, feedbackType: input.feedback_type, subject: input.subject,
      description: input.description, rating: input.rating,
    });
    if (input.feedback_type === 'COMPLAINT') {
      await notify(client, {
        userIds: (await userRepo.activeUserIdsByRole(client, 'SPORTS_OFFICER')).filter((u) => u !== user.user_id),
        title: 'New complaint', message: `${user.name}: ${input.subject}`, type: 'FEEDBACK_RECEIVED',
        audienceType: 'ROLE', audienceRef: 'SPORTS_OFFICER', relatedEntity: 'feedback', relatedId: fId, createdBy: user.user_id,
      });
    }
    await audit.log(client, { actor: user, ip: meta.ip, action: 'FEEDBACK_SUBMITTED', entityType: 'feedback', entityId: fId, metadata: { type: input.feedback_type } });
    return fId;
  });
  return repo.findById(db, id);
}

async function listMine(user, query) {
  const { rows, total } = await repo.list(db, { status: query.status, user_id: user.user_id, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listAll(query) {
  const { rows, total } = await repo.list(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  const fb = await repo.findById(db, id);
  if (!fb || (fb.user_id !== user.user_id && !can(user, 'feedback.view_all'))) throw ApiError.notFound('FEEDBACK_NOT_FOUND', 'Feedback not found');
  return fb;
}

async function respond(user, id, { status, response }, meta = {}) {
  await db.withTransaction(async (client) => {
    const fb = await repo.findById(client, id, { lock: true });
    if (!fb) throw ApiError.notFound('FEEDBACK_NOT_FOUND', 'Feedback not found');
    if (fb.status === 'RESOLVED' && status === 'RESOLVED' && !response) {
      throw ApiError.unprocessable('NO_CHANGE', 'This feedback is already resolved');
    }
    await repo.respond(client, id, { status, response, respondedBy: user.user_id });
    if (response || status !== fb.status) {
      await notify(client, {
        userIds: [fb.user_id], title: `Your ${fb.feedback_type.toLowerCase()}: ${fb.subject}`,
        message: response ? `Response from the sports office: ${response}` : `Status changed to ${status.replace('_', ' ').toLowerCase()}.`,
        type: 'FEEDBACK_RESPONDED', relatedEntity: 'feedback', relatedId: id, createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'FEEDBACK_RESPONDED', entityType: 'feedback', entityId: id,
      before: { status: fb.status }, after: { status, response },
    });
  });
  return repo.findById(db, id);
}

module.exports = { submit, listMine, listAll, get, respond };
