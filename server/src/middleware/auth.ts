import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/env';

/**
 * Optional shared-secret gate. Disabled unless API_TOKEN is set, so local
 * development stays friction-free while a shared deployment can be locked down.
 */
export const requireApiToken = (req: Request, res: Response, next: NextFunction): void => {
  if (!config.apiToken) {
    next();
    return;
  }

  const header = req.header('x-api-key') ?? req.header('authorization')?.replace(/^Bearer\s+/i, '');
  if (header && header === config.apiToken) {
    next();
    return;
  }

  res.status(401).json({ error: 'Unauthorized', message: 'A valid x-api-key header is required.' });
};
