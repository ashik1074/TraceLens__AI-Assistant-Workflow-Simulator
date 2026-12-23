import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { config } from '../config/env';

export const SESSION_COOKIE = 'tl_session';

/**
 * Stateless signed session: base64url(payload).base64url(HMAC-SHA256).
 * Without SESSION_SECRET a random one is made at boot — it works, but every
 * restart signs everyone out, so the startup log warns about it.
 */
const secret = config.auth.sessionSecret ?? randomBytes(32).toString('hex');
export const sessionSecretIsEphemeral = !config.auth.sessionSecret;

interface Payload {
  sub: string;
  exp: number;
  iat: number;
}

const sign = (body: string) => createHmac('sha256', secret).update(body).digest('base64url');

export const createToken = (email: string, maxAgeMs: number): string => {
  const now = Date.now();
  const body = Buffer.from(JSON.stringify({ sub: email, iat: now, exp: now + maxAgeMs } satisfies Payload)).toString(
    'base64url',
  );
  return `${body}.${sign(body)}`;
};

export const readToken = (token: string | undefined): Payload | undefined => {
  if (!token) return undefined;
  const [body, mac] = token.split('.');
  if (!body || !mac) return undefined;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    return typeof payload.sub === 'string' && payload.exp > Date.now() ? payload : undefined;
  } catch {
    return undefined;
  }
};

export const readCookie = (req: Request, name: string): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
};

const secure = (req: Request): boolean => {
  const mode = config.auth.secureCookie;
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  return req.secure || req.header('x-forwarded-proto') === 'https';
};

export const setSessionCookie = (req: Request, res: Response, token: string, maxAgeMs?: number): void => {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secure(req),
    path: '/',
    // No maxAge = a browser-session cookie, gone when the browser closes.
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  });
};

export const clearSessionCookie = (req: Request, res: Response): void => {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: secure(req), path: '/' });
};
