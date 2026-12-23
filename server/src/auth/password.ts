import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

/**
 * scrypt password hashes, stored as `scrypt$N$r$p$salt$hash` (base64).
 * Node's built-in scrypt is memory-hard, so no extra dependency is needed.
 */
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
};

export const verifyPassword = (password: string, stored: string): boolean => {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/** Verified against when the email is unknown, so timing does not reveal which emails exist. */
export const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'));
