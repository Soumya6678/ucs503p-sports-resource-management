'use strict';

const { z } = require('zod');

/** zod fields to spread into any list query schema. */
const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

/** { limit, offset } for SQL from a validated query. */
function pageParams(query) {
  return { limit: query.limit, offset: (query.page - 1) * query.limit };
}

/** meta block for list responses. */
function pageMeta(query, total) {
  return { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) };
}

module.exports = { paginationFields, pageParams, pageMeta };
