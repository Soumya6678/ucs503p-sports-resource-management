'use strict';

/** Send a success response: { success: true, data, meta? } */
function ok(res, data, { status = 200, meta } = {}) {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  return res.status(status).json(body);
}

function created(res, data) {
  return ok(res, data, { status: 201 });
}

module.exports = { ok, created };
