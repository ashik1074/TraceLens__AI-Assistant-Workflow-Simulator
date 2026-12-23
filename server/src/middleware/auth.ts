import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/env';
import { SESSION_COOKIE, readCookie, readToken } from '../auth/session';
import { findUser } from '../auth/users';

/**
 * Every log route needs a signed-in user. Scripts and probes may instead send
 * the shared API_TOKEN (x-api-key / Bearer) when one is configured.
 */
export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  if (config.apiToken) {
    const key = req.header('x-api-key') ?? req.header('authorization')?.replace(/^Bearer\s+/i, '');
    if (key && key === config.apiToken) {
      next();
      return;
    }
  }

  const session = readToken(readCookie(req, SESSION_COOKIE));
  // A user removed from the users file loses access at once, even mid-session.
  if (session && findUser(session.sub)) {
    res.locals.user = session.sub;
    next();
    return;
  }

  res.status(401).json({ error: 'Unauthorized', message: 'Please sign in to continue.', code: 'AUTH_REQUIRED' });
};
