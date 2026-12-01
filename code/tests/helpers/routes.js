'use strict';

/** Lists every route registered in the Express 5 app as { method, path }, e.g. GET /api/teams/:id. */
function listRoutes(app) {
  const out = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          out.push({ method: method.toUpperCase(), path: `${prefix}${layer.route.path}`.replace(/\/$/, '') || '/' });
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        walk(layer.handle.stack, `${prefix}${layer.rawPath && layer.rawPath !== '/' ? layer.rawPath : ''}`);
      }
    }
  };
  walk(app.router.stack, '');
  return out;
}

/** Does a concrete URL path (e.g. /api/teams/5) match a route pattern (e.g. /api/teams/:id)? */
function matches(pattern, path) {
  const p = pattern.split('/');
  const a = path.split('?')[0].split('/');
  return p.length === a.length && p.every((seg, i) => seg.startsWith(':') || seg === a[i]);
}

module.exports = { listRoutes, matches };
