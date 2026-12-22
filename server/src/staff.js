// The only way to make a route for moderators or admins: it checks the role and records what
// was done, so a new route cannot forget either.
import { requireAuth } from './auth.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';

/**
 * `handler(req)` does the work and returns { body, target, detail }. Only work that succeeded
 * is recorded. Keep names, emails and message text out of `detail`.
 */
export function staffRoute(router, method, path, { action, roles = ['admin'] }, handler) {
  const allow = (req, _res, next) =>
    next(roles.includes(req.user.role) ? undefined : new HttpError(403, 'You do not have permission to do that'));
  router[method](path, requireAuth, allow, async (req, res) => {
    const { body, target = null, detail = null } = await handler(req);
    await query(
      'INSERT INTO audit_log (actor_id, actor_role, action, target, detail) VALUES ($1, $2, $3, $4, $5)',
      [req.user.id, req.user.role, action, target, detail]);
    res.json(body);
  });
}
