'use strict';

const { ZodError } = require('zod');
const ApiError = require('../utils/ApiError');
const env = require('../config/env');

function notFound(req, res, next) {
  next(ApiError.notFound('ROUTE_NOT_FOUND', `No route for ${req.method} ${req.originalUrl}`));
}

// PostgreSQL errors that can reach here when a constraint catches something the service did not.
function fromPgError(err) {
  switch (err.code) {
    case '23505':
      return ApiError.conflict('DUPLICATE', 'A record with these details already exists', { constraint: err.constraint });
    case '23P01':
      return ApiError.conflict('CONFLICT', 'This conflicts with an existing record', { constraint: err.constraint });
    case '23503':
      return ApiError.badRequest('INVALID_REFERENCE', 'A referenced record does not exist', { constraint: err.constraint });
    case '23514':
      return ApiError.unprocessable('CONSTRAINT_VIOLATION', 'The change would break a data rule', { constraint: err.constraint });
    case '22P02':
    case '22007':
    case '22008':
      return ApiError.badRequest('INVALID_INPUT', 'A value has an invalid format');
    default:
      return null;
  }
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let apiError = null;

  if (err instanceof ApiError) {
    apiError = err;
  } else if (err instanceof ZodError) {
    apiError = ApiError.badRequest(
      'VALIDATION_ERROR',
      'Some fields are missing or invalid',
      err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  } else if (err.type === 'entity.parse.failed') {
    apiError = ApiError.badRequest('INVALID_JSON', 'Request body is not valid JSON');
  } else if (err.type === 'entity.too.large') {
    apiError = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  } else if (err.code && typeof err.code === 'string') {
    apiError = fromPgError(err);
  }

  if (!apiError) {
    if (!env.isTest) console.error(err);
    apiError = new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong');
  }

  const body = { success: false, error: { code: apiError.code, message: apiError.message } };
  if (apiError.details !== undefined) body.error.details = apiError.details;
  res.status(apiError.status).json(body);
}

module.exports = { errorHandler, notFound };
