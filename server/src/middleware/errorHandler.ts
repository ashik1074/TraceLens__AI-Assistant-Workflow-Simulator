import type { NextFunction, Request, Response } from 'express';
import { RemoteReadError } from '../services/sshClient';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const notFound = (_req: Request, res: Response): void => {
  res.status(404).json({ error: 'Not Found', message: 'Unknown API route.' });
};

/** Maps internal failures onto messages a QA engineer can act on. */
export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.name, message: err.message, code: err.code });
    return;
  }

  if (err instanceof RemoteReadError) {
    const status = err.code === 'AUTH' ? 502 : err.code === 'NOT_FOUND' ? 404 : 504;
    res.status(status).json({ error: 'RemoteReadError', message: err.message, code: err.code });
    return;
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  console.error('[api] unhandled error:', err);
  res.status(500).json({ error: 'InternalServerError', message });
};
