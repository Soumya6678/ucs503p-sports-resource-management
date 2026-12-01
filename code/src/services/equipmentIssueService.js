'use strict';

// Physical handover (issue), return with inspection, lost items and fines. Sports Officer / Admin.
// Every stock movement runs in one transaction with the equipment row locked.

const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const { can } = require('../middleware/auth');
const { pageParams, pageMeta } = require('../utils/pagination');
const repo = require('../repositories/equipmentRepository');
const maintenanceRepo = require('../repositories/maintenanceRepository');
const userRepo = require('../repositories/userRepository');
const settings = require('./settingsService');
const audit = require('./auditService');
const housekeeping = require('./housekeepingService');
const { notify } = require('../notifications/notificationService');

const rupees = (n) => `₹${Number(n).toFixed(2)}`;
const round2 = (n) => Math.round(n * 100) / 100;

async function issueOr404(client, id, opts) {
  const i = await repo.findIssue(client, id, opts);
  if (!i) throw ApiError.notFound('ISSUE_NOT_FOUND', 'Issue record not found');
  return i;
}

// ---------------------------------------------------------------- issue

async function issue(user, { request_id: requestId, quantity, remarks }, meta = {}) {
  const issueId = await db.withTransaction(async (client) => {
    const r = await repo.findRequest(client, requestId, { lock: true });
    if (!r) throw ApiError.notFound('REQUEST_NOT_FOUND', 'Equipment request not found');
    if (['ACCEPTED', 'WAITLISTED'].includes(r.status) && new Date(r.expires_at) <= new Date()) {
      await repo.setRequestStatus(client, requestId, 'EXPIRED');
      return { expired: true };
    }
    if (!['ACCEPTED', 'WAITLISTED'].includes(r.status)) {
      throw ApiError.unprocessable('REQUEST_NOT_OPEN', `This request is ${r.status.toLowerCase()}`);
    }
    const requester = await userRepo.findAuthContext(client, r.user_id);
    if (requester.account_status !== 'ACTIVE') throw ApiError.unprocessable('REQUESTER_INACTIVE', 'The requester\'s account is not active');

    const qty = quantity ?? r.requested_quantity;
    if (r.requester_role === 'STUDENT' && qty !== r.requested_quantity) {
      throw ApiError.unprocessable('PARTIAL_NOT_ALLOWED', 'Student requests must be issued in full');
    }
    if (qty > r.requested_quantity) {
      throw ApiError.unprocessable('EXCEEDS_REQUEST', `Only ${r.requested_quantity} unit(s) were requested`);
    }

    const eq = await repo.findById(client, r.equipment_id, { lock: true });
    if (eq.status !== 'ACTIVE') throw ApiError.unprocessable('EQUIPMENT_ARCHIVED', 'This equipment has been withdrawn');
    if (eq.available_quantity < qty) {
      throw ApiError.unprocessable('INSUFFICIENT_STOCK', `Only ${eq.available_quantity} × ${eq.name} available right now`,
        { available_quantity: eq.available_quantity });
    }

    const [dueDays, dueTime] = await Promise.all([settings.get(client, 'equipment.due_days'), settings.get(client, 'equipment.due_time')]);
    const id = await repo.insertIssue(client, {
      requestId, userId: r.user_id, equipmentId: eq.equipment_id, quantity: qty, issuedBy: user.user_id, dueDays, dueTime,
    });
    await repo.moveStock(client, eq.equipment_id, { available: -qty, issued: qty });
    await repo.setRequestStatus(client, requestId, 'ISSUED');

    const created = await repo.findIssue(client, id);
    const due = new Date(created.due_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
    await notify(client, {
      userIds: [r.user_id], title: 'Equipment issued',
      message: `${qty} × ${eq.name} issued to you${qty < r.requested_quantity ? ` (${r.requested_quantity} requested)` : ''}. Please return by ${due}.`,
      type: 'EQUIPMENT_ISSUED', relatedEntity: 'equipment_issue', relatedId: id, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_ISSUED', entityType: 'equipment_issue', entityId: id,
      after: { request_id: requestId, equipment_id: eq.equipment_id, quantity: qty, user_id: r.user_id },
      metadata: { remarks, available_before: eq.available_quantity, available_after: eq.available_quantity - qty },
    });
    return { id };
  });
  if (issueId.expired) throw ApiError.unprocessable('REQUEST_EXPIRED', 'This request has expired');
  return repo.findIssue(db, issueId.id);
}

async function listAll(query) {
  await housekeeping.markOverdueIssues();
  const { rows, total } = await repo.listIssues(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function listMine(user, query) {
  await housekeeping.markOverdueIssues();
  const { rows, total } = await repo.listIssues(db, { ...query, user_id: user.user_id, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function get(user, id) {
  await housekeeping.markOverdueIssues();
  const i = await repo.findIssue(db, id);
  if (!i || (i.user_id !== user.user_id && !can(user, 'equipment.issue'))) throw ApiError.notFound('ISSUE_NOT_FOUND', 'Issue record not found');
  return {
    ...i,
    returns: await repo.returnsOfIssue(db, id),
    fines: (await repo.listFines(db, { issue_id: id })).rows,
  };
}

// ---------------------------------------------------------------- return

/**
 * Records returned items after the officer inspects them. One call may contain up to three
 * batches (e.g. 2 GOOD + 1 DAMAGED):
 *   GOOD      → back to the store
 *   DAMAGED   → to maintenance (a maintenance request is created) + fine
 *   DESTROYED → written off (total stock reduced) + fine
 */
async function recordReturn(user, { issue_id: issueId, items }, meta = {}) {
  const summary = await db.withTransaction(async (client) => {
    const iss = await issueOr404(client, issueId, { lock: true });
    if (!['ACTIVE', 'PARTIALLY_RETURNED', 'OVERDUE'].includes(iss.status)) {
      throw ApiError.unprocessable('ISSUE_CLOSED', `This issue is already ${iss.status.toLowerCase()}`);
    }
    const totalQty = items.reduce((n, i) => n + i.quantity, 0);
    if (totalQty > iss.outstanding_quantity) {
      throw ApiError.unprocessable('EXCEEDS_OUTSTANDING',
        `Only ${iss.outstanding_quantity} unit(s) are still out on this issue`, { outstanding_quantity: iss.outstanding_quantity });
    }
    const eq = await repo.findById(client, iss.equipment_id, { lock: true });

    const result = { returns: [], fines: [], maintenance_ids: [] };
    let returned = 0;
    let writtenOff = 0;
    for (const item of items) {
      const returnId = await repo.insertReturn(client, {
        issueId, quantity: item.quantity, outcome: item.outcome, receivedBy: user.user_id, remarks: item.remarks,
      });
      result.returns.push({ return_id: returnId, quantity: item.quantity, outcome: item.outcome });

      if (item.outcome === 'GOOD') {
        await repo.moveStock(client, eq.equipment_id, { issued: -item.quantity, available: item.quantity });
        returned += item.quantity;
      } else if (item.outcome === 'DAMAGED') {
        await repo.moveStock(client, eq.equipment_id, { issued: -item.quantity, maintenance: item.quantity });
        returned += item.quantity;
        const mId = await maintenanceRepo.insertRequest(client, {
          equipmentId: eq.equipment_id, quantity: item.quantity, source: 'RETURN_INSPECTION', returnId,
          reportedBy: user.user_id,
          description: item.remarks || `Damaged on return (issue #${issueId}, returned by ${iss.user_name})`,
        });
        await maintenanceRepo.insertHistory(client, { maintenanceId: mId, toStatus: 'REPORTED', changedBy: user.user_id, remarks: 'Created on return inspection' });
        result.maintenance_ids.push(mId);
      } else {
        await repo.moveStock(client, eq.equipment_id, { issued: -item.quantity, total: -item.quantity });
        writtenOff += item.quantity;
      }

      if (item.outcome !== 'GOOD') {
        const amount = item.fine_amount ?? round2(Number(eq.replacement_cost) * item.quantity);
        if (amount > 0) {
          const fineId = await repo.insertFine(client, {
            userId: iss.user_id, issueId, returnId, amount, imposedBy: user.user_id,
            reason: `${item.quantity} × ${eq.name} returned ${item.outcome.toLowerCase()}`,
          });
          result.fines.push({ fine_id: fineId, amount });
        }
      }
    }

    const outstandingAfter = iss.outstanding_quantity - totalQty;
    let status = 'RETURNED';
    if (outstandingAfter > 0) status = new Date(iss.due_at) < new Date() ? 'OVERDUE' : 'PARTIALLY_RETURNED';
    await repo.recordIssueProgress(client, issueId, { returned, writtenOff, status });

    const fineTotal = result.fines.reduce((n, f) => n + f.amount, 0);
    await notify(client, {
      userIds: [iss.user_id], title: 'Equipment return recorded',
      message: `Return of ${totalQty} × ${eq.name} recorded.${outstandingAfter ? ` ${outstandingAfter} still to return.` : ''}`
        + (fineTotal ? ` A fine of ${rupees(fineTotal)} was imposed for damaged items.` : ''),
      type: 'EQUIPMENT_RETURNED', relatedEntity: 'equipment_issue', relatedId: issueId, createdBy: user.user_id,
    });
    if (result.maintenance_ids.length) {
      await notify(client, {
        userIds: await userRepo.activeUserIdsByRole(client, 'MAINTENANCE_STAFF'), title: 'Damaged equipment reported',
        message: `${eq.name} was returned damaged and needs repair.`, type: 'DAMAGE_REPORTED', audienceType: 'ROLE',
        audienceRef: 'MAINTENANCE_STAFF', relatedEntity: 'maintenance_request', relatedId: result.maintenance_ids[0], createdBy: user.user_id,
      });
    }
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_RETURNED', entityType: 'equipment_issue', entityId: issueId,
      before: { status: iss.status, outstanding_quantity: iss.outstanding_quantity },
      after: { status, outstanding_quantity: outstandingAfter }, metadata: { items, ...result },
    });
    return result;
  });
  return { issue: await repo.findIssue(db, issueId), ...summary };
}

/** Writes off items that were never returned, once they are long enough overdue. */
async function markLost(user, issueId, { fine_amount: fineAmount, remarks }, meta = {}) {
  await housekeeping.markOverdueIssues();
  const summary = await db.withTransaction(async (client) => {
    const iss = await issueOr404(client, issueId, { lock: true });
    if (iss.status !== 'OVERDUE') throw ApiError.unprocessable('NOT_OVERDUE', 'Only overdue issues can be marked lost');
    const lostAfter = await settings.get(client, 'equipment.lost_after_days');
    const lostFrom = new Date(new Date(iss.due_at).getTime() + lostAfter * 86400000);
    if (new Date() < lostFrom) {
      throw ApiError.unprocessable('TOO_EARLY', `Items can be marked lost ${lostAfter} day(s) after the due date (from ${lostFrom.toISOString()})`);
    }
    const eq = await repo.findById(client, iss.equipment_id, { lock: true });
    const qty = iss.outstanding_quantity;
    const returnId = await repo.insertReturn(client, { issueId, quantity: qty, outcome: 'LOST', receivedBy: user.user_id, remarks });
    await repo.moveStock(client, eq.equipment_id, { issued: -qty, total: -qty });
    await repo.recordIssueProgress(client, issueId, { writtenOff: qty, status: 'LOST' });
    const amount = fineAmount ?? round2(Number(eq.replacement_cost) * qty);
    let fineId = null;
    if (amount > 0) {
      fineId = await repo.insertFine(client, {
        userId: iss.user_id, issueId, returnId, amount, imposedBy: user.user_id, reason: `${qty} × ${eq.name} not returned (lost)`,
      });
    }
    await notify(client, {
      userIds: [iss.user_id], title: 'Equipment marked lost',
      message: `${qty} × ${eq.name} was never returned and has been marked lost.${amount ? ` A fine of ${rupees(amount)} was imposed.` : ''}`,
      type: 'EQUIPMENT_LOST', relatedEntity: 'equipment_issue', relatedId: issueId, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: 'EQUIPMENT_LOST', entityType: 'equipment_issue', entityId: issueId,
      metadata: { quantity: qty, fine_id: fineId, amount, remarks },
    });
    return { written_off: qty, fine_id: fineId, fine_amount: amount };
  });
  return { issue: await repo.findIssue(db, issueId), ...summary };
}

// ---------------------------------------------------------------- fines

async function listFines(query) {
  const { rows, total } = await repo.listFines(db, { ...query, ...pageParams(query) });
  return { items: rows, meta: pageMeta(query, total) };
}

async function myFines(user, { status }) {
  const { rows } = await repo.listFines(db, { status, user_id: user.user_id });
  const unpaid = rows.filter((f) => f.status === 'UNPAID').reduce((n, f) => n + Number(f.amount), 0);
  return { unpaid_total: round2(unpaid), fines: rows };
}

async function settleFine(user, fineId, { status, remarks }, meta = {}) {
  await db.withTransaction(async (client) => {
    const fine = await repo.findFine(client, fineId, { lock: true });
    if (!fine) throw ApiError.notFound('FINE_NOT_FOUND', 'Fine not found');
    if (fine.status !== 'UNPAID') throw ApiError.unprocessable('FINE_SETTLED', `This fine is already ${fine.status.toLowerCase()}`);
    await repo.settleFine(client, fineId, { status, settledBy: user.user_id, remarks });
    await notify(client, {
      userIds: [fine.user_id], title: status === 'PAID' ? 'Fine paid' : 'Fine waived',
      message: `Your fine of ${rupees(fine.amount)} (${fine.reason}) is marked ${status.toLowerCase()}.`,
      type: 'FINE_SETTLED', relatedEntity: 'fine', relatedId: fineId, createdBy: user.user_id,
    });
    await audit.log(client, {
      actor: user, ip: meta.ip, action: `FINE_${status}`, entityType: 'fine', entityId: fineId,
      before: { status: 'UNPAID' }, after: { status, remarks },
    });
  });
  return repo.findFine(db, fineId);
}

module.exports = { issue, listAll, listMine, get, recordReturn, markLost, listFines, myFines, settleFine };
