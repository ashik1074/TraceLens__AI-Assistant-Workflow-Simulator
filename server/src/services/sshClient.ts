import { Client, type ConnectConfig } from 'ssh2';
import { config, type ComponentCredentials } from '../config/env';
import type { LogComponent } from '../types';

export class RemoteReadError extends Error {
  constructor(
    message: string,
    readonly code: 'AUTH' | 'CONNECT' | 'NOT_FOUND' | 'EXEC' | 'TIMEOUT',
  ) {
    super(message);
    this.name = 'RemoteReadError';
  }
}

/** Paths come from configuration only; nothing user-supplied reaches the shell. */
export const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const classify = (raw: string, username: string): RemoteReadError => {
  const message = raw.toLowerCase();
  if (message.includes('all configured authentication methods failed') || message.includes('authentication')) {
    return new RemoteReadError(
      `SSH authentication failed for user "${username}". Check the username and password in server/.env.`,
      'AUTH',
    );
  }
  if (message.includes('timed out') || message.includes('timeout')) {
    return new RemoteReadError(
      `Timed out connecting to ${config.ssh.host}:${config.ssh.port}.`,
      'TIMEOUT',
    );
  }
  return new RemoteReadError(
    `Cannot reach ${config.ssh.host}:${config.ssh.port} — ${raw}`,
    'CONNECT',
  );
};

const connectConfigFor = (credentials: ComponentCredentials): ConnectConfig => ({
  host: config.ssh.host,
  port: config.ssh.port,
  username: credentials.username,
  password: credentials.privateKey ? undefined : credentials.password,
  privateKey: credentials.privateKey,
  passphrase: credentials.passphrase,
  readyTimeout: config.ssh.readyTimeout,
  keepaliveInterval: 10_000,
  keepaliveCountMax: 3,
});

/**
 * One SSH connection per account, kept open between refreshes so a 10-second
 * auto refresh does not pay a fresh handshake every time. A connection that
 * errors or closes is dropped and the next command reconnects.
 */
class PooledConnection {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(private readonly credentials: ComponentCredentials) {}

  private drop() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const client = this.client;
    this.client = null;
    this.connecting = null;
    try {
      client?.end();
    } catch {
      /* already gone */
    }
  }

  private touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    // Close idle connections after five minutes without a read.
    this.idleTimer = setTimeout(() => this.drop(), 5 * 60_000);
    this.idleTimer.unref();
  }

  private connect(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    if (this.connecting) return this.connecting;

    this.connecting = new Promise<Client>((resolve, reject) => {
      const client = new Client();
      let ready = false;
      client
        .on('ready', () => {
          ready = true;
          this.client = client;
          this.connecting = null;
          resolve(client);
        })
        .on('error', (err) => {
          if (!ready) {
            this.connecting = null;
            reject(classify(err.message, this.credentials.username));
          }
          if (this.client === client) this.drop();
        })
        .on('close', () => {
          if (this.client === client) this.drop();
        })
        .connect(connectConfigFor(this.credentials));
    });
    return this.connecting;
  }

  private execOnce(client: Client, command: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) {
          reject(new RemoteReadError(err.message, 'EXEC'));
          return;
        }
        const chunks: Buffer[] = [];
        let stderr = '';
        stream
          .on('close', (code: number | null) => {
            if (code === 0 || code === null) {
              resolve(Buffer.concat(chunks));
            } else if (/no such file|not found|cannot stat/i.test(stderr)) {
              reject(new RemoteReadError(stderr.trim() || 'File does not exist.', 'NOT_FOUND'));
            } else {
              reject(
                new RemoteReadError(stderr.trim() || `Remote command exited with code ${code}.`, 'EXEC'),
              );
            }
          })
          .on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
      });
    });
  }

  /** Runs one fixed command and resolves with its raw stdout. */
  async exec(command: string): Promise<Buffer> {
    this.touch();
    let client = await this.connect();
    try {
      return await this.execOnce(client, command);
    } catch (err) {
      // A NOT_FOUND is a real answer; anything else may be a dead pooled
      // connection, so retry once on a fresh one.
      if (err instanceof RemoteReadError && err.code === 'NOT_FOUND') throw err;
      this.drop();
      client = await this.connect();
      return this.execOnce(client, command);
    }
  }
}

const pool = new Map<LogComponent, PooledConnection>();

export const sshExec = (component: LogComponent, command: string): Promise<Buffer> => {
  let connection = pool.get(component);
  if (!connection) {
    connection = new PooledConnection(config.credentials[component]);
    pool.set(component, connection);
  }
  return connection.exec(command);
};
