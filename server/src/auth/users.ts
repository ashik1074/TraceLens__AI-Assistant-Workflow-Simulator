import fs from 'fs';
import { config } from '../config/env';

export interface StoredUser {
  email: string;
  name: string;
  role: string;
  passwordHash: string;
}

export interface PublicUser {
  email: string;
  name: string;
  role: string;
}

let cache: { mtimeMs: number; users: StoredUser[] } | undefined;

/** Re-read when the file changes, so a user added with `npm run user:add` works without a restart. */
export const loadUsers = (): StoredUser[] => {
  const file = config.auth.usersFile;
  try {
    const { mtimeMs } = fs.statSync(file);
    if (cache && cache.mtimeMs === mtimeMs) return cache.users;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { users?: StoredUser[] };
    const users = (parsed.users ?? []).filter((u) => u.email && u.passwordHash);
    cache = { mtimeMs, users };
    return users;
  } catch (err) {
    console.warn(`[auth] could not read ${file}: ${(err as Error).message}`);
    return [];
  }
};

export const findUser = (email: string): StoredUser | undefined => {
  const wanted = email.trim().toLowerCase();
  return loadUsers().find((u) => u.email.toLowerCase() === wanted);
};

export const toPublic = (u: StoredUser): PublicUser => ({ email: u.email, name: u.name, role: u.role });
