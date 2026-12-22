import fs from 'fs/promises';
import path from 'path';
import { config } from '../config/env';
import type { LogComponent } from '../types';
import { RemoteReadError, shellQuote, sshExec } from './sshClient';

export interface FileInfo {
  /** Absolute path. */
  path: string;
  /** Basename. */
  name: string;
  size: number;
  /** Seconds since epoch. */
  mtime: number;
  /** Changes when the file is rotated and recreated. */
  inode: string;
}

/**
 * The three read-only operations the log store needs. The SSH transport runs
 * fixed `stat`/`find`/`tail` commands on the log server; the local transport
 * does the same against the bundled demo logs.
 */
export interface LogTransport {
  stat(component: LogComponent, filePath: string): Promise<FileInfo | null>;
  list(component: LogComponent, dir: string): Promise<FileInfo[]>;
  /** Bytes from `offset` (0-based) to the end of the file. */
  readFrom(component: LogComponent, filePath: string, offset: number): Promise<Buffer>;
}

/** Only plain file names are ever interpolated into a command. */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

const sshTransport: LogTransport = {
  async stat(component, filePath) {
    try {
      const out = (await sshExec(component, `stat -c '%s %Y %i' -- ${shellQuote(filePath)}`))
        .toString('utf8')
        .trim();
      const [size, mtime, inode] = out.split(/\s+/);
      return {
        path: filePath,
        name: path.posix.basename(filePath),
        size: Number(size),
        mtime: Number(mtime),
        inode: inode ?? '',
      };
    } catch (err) {
      if (err instanceof RemoteReadError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  },

  async list(component, dir) {
    let out: string;
    try {
      out = (
        await sshExec(
          component,
          `find ${shellQuote(dir)} -maxdepth 1 -type f -printf '%f\\t%s\\t%T@\\t%i\\n'`,
        )
      ).toString('utf8');
    } catch (err) {
      if (err instanceof RemoteReadError && err.code === 'NOT_FOUND') return [];
      throw err;
    }
    return out
      .split('\n')
      .map((line) => line.split('\t'))
      .filter((parts) => parts.length >= 4 && SAFE_NAME.test(parts[0]))
      .map(([name, size, mtime, inode]) => ({
        path: path.posix.join(dir, name),
        name,
        size: Number(size),
        mtime: Math.floor(Number(mtime)),
        inode,
      }));
  },

  async readFrom(component, filePath, offset) {
    const start = Math.max(Math.trunc(offset), 0) + 1; // tail -c +N is 1-based
    return sshExec(component, `tail -c +${start} -- ${shellQuote(filePath)}`);
  },
};

const localTransport: LogTransport = {
  async stat(_component, filePath) {
    try {
      const s = await fs.stat(filePath);
      return {
        path: filePath,
        name: path.basename(filePath),
        size: s.size,
        mtime: Math.floor(s.mtimeMs / 1000),
        inode: String(s.ino),
      };
    } catch {
      return null;
    }
  },

  async list(_component, dir) {
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const infos = await Promise.all(
      names.filter((n) => SAFE_NAME.test(n)).map((n) => localTransport.stat('AGW', path.join(dir, n))),
    );
    return infos.filter((i): i is FileInfo => i !== null);
  },

  async readFrom(_component, filePath, offset) {
    const handle = await fs.open(filePath, 'r');
    try {
      const { size } = await handle.stat();
      const length = Math.max(size - offset, 0);
      const buffer = Buffer.alloc(length);
      if (length) await handle.read(buffer, 0, length, offset);
      return buffer;
    } finally {
      await handle.close();
    }
  },
};

export const transport: LogTransport = config.logSource === 'ssh' ? sshTransport : localTransport;

/** Where each component's files live in demo mode (mirrors the server layout). */
export const mockSource = (component: LogComponent) => {
  const base = path.join(config.mockDir, component.toLowerCase());
  const currentName: Record<LogComponent, string> = {
    AGW: 'agw-io-core1-qa-QA-1.log',
    AGS: 'ags-io-core1-qa-ags.log',
    AOS: 'uvicorn.log',
    CAS: 'cas.log',
  };
  return {
    current: path.join(base, currentName[component]),
    archiveDir: component === 'AOS' ? '' : path.join(base, 'archive'),
    archivePattern: config.sources[component].archivePattern,
  };
};
