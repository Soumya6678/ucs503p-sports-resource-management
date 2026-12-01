'use strict';

/**
 * Validates req.body / req.query / req.params against zod schemas.
 * Parsed (typed, trimmed, defaulted) values are placed on `req.valid.{body,query,params}`;
 * controllers read only from there. Unknown body fields are rejected by `.strict()` schemas,
 * so a client cannot slip in fields such as `role` or `user_id`.
 */
function validate(schemas) {
  return (req, res, next) => {
    req.valid = req.valid || {};
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      // A missing JSON body arrives as undefined; validate it as an empty object.
      const input = req[part] === undefined ? {} : req[part];
      req.valid[part] = schemas[part].parse(input); // throws ZodError → errorHandler → 400
    }
    next();
  };
}

module.exports = validate;
