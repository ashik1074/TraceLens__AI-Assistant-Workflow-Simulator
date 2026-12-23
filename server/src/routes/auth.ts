import { Router, type Request } from 'express';
import { config } from '../config/env';
import { DUMMY_HASH, verifyPassword } from '../auth/password';
import {
  SESSION_COOKIE,
  clearSessionCookie,
  createToken,
  readCookie,
  readToken,
  setSessionCookie,
} from '../auth/session';
import { findUser, toPublic } from '../auth/users';

export const authRouter = Router();

/**
 * Failed sign-ins are counted per email (5 in 15 min locks that account) and
 * per client address (20, so one office behind a shared address is not locked
 * out by a single person mistyping).
 */
const WINDOW_MS = 15 * 60_000;
const limitFor = (key: string) => (key.startsWith('email:') ? 5 : 20);
const failures = new Map<string, { count: number; first: number }>();

const keysFor = (req: Request, email: string) => [`ip:${req.ip}`, `email:${email}`];

const lockedFor = (keys: string[]): number => {
  const now = Date.now();
  let wait = 0;
  for (const key of keys) {
    const entry = failures.get(key);
    if (!entry) continue;
    if (now - entry.first > WINDOW_MS) {
      failures.delete(key);
      continue;
    }
    if (entry.count >= limitFor(key)) wait = Math.max(wait, entry.first + WINDOW_MS - now);
  }
  return wait;
};

const recordFailure = (keys: string[]) => {
  const now = Date.now();
  for (const key of keys) {
    const entry = failures.get(key);
    if (!entry || now - entry.first > WINDOW_MS) failures.set(key, { count: 1, first: now });
    else entry.count += 1;
  }
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

authRouter.post('/login', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const remember = req.body?.remember === true;

  if (!EMAIL_RE.test(email) || !password || password.length > 256) {
    res.status(400).json({ error: 'BadRequest', message: 'Enter a valid email address and password.' });
    return;
  }

  const keys = keysFor(req, email);
  const wait = lockedFor(keys);
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60_000);
    res
      .status(429)
      .json({ error: 'TooManyAttempts', message: `Too many failed attempts. Try again in ${minutes} min.` });
    return;
  }

  const user = findUser(email);
  // Always run one hash check so a wrong email takes as long as a wrong password.
  const ok = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH) && Boolean(user);
  if (!ok || !user) {
    recordFailure(keys);
    res.status(401).json({ error: 'InvalidCredentials', message: 'The email or password is incorrect.' });
    return;
  }

  for (const key of keys) failures.delete(key);
  const maxAge = remember ? config.auth.rememberDays * 86_400_000 : config.auth.sessionHours * 3_600_000;
  setSessionCookie(req, res, createToken(user.email, maxAge), remember ? maxAge : undefined);
  console.log(`[auth] ${user.email} signed in${remember ? ' (remembered)' : ''}`);
  res.json({ user: toPublic(user) });
});

authRouter.post('/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  const session = readToken(readCookie(req, SESSION_COOKIE));
  const user = session ? findUser(session.sub) : undefined;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized', message: 'Not signed in.' });
    return;
  }
  res.json({ user: toPublic(user) });
});
