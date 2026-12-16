import { NextFunction, Request, Response } from 'express';

interface IRateLimitEntry {
    count: number;
    resetAt: number;
}

export interface IRateLimiterOptions {
    maxRequests: number;

    /**
     * Returns the current time in milliseconds. Tests replace it.
     */
    now?: () => number;
    windowMs: number;
}

export interface IRateLimiter {
    (req: Request, res: Response, next: NextFunction): void;

    /**
     * The number of client IPs the limiter is tracking.
     */
    size: () => number;
}

/**
 * Creates a simple in-memory, per-IP rate limiter.
 *
 * Each limiter keeps its own counts, so a request that passes several limiters
 * is counted once by each of them. Entries whose window has ended are removed
 * at most once per window, so the store does not grow with every IP ever seen.
 *
 * For a multi-process / multi-node deployment replace this with a shared
 * store (e.g. Redis via express-rate-limit + rate-limit-redis).
 */
export function createRateLimiter({ maxRequests, now = Date.now, windowMs }: IRateLimiterOptions): IRateLimiter {
    const store = new Map<string, IRateLimitEntry>();
    let nextSweepAt = now() + windowMs;

    const sweep = (time: number) => {
        if (time < nextSweepAt) {
            return;
        }

        for (const [ ip, entry ] of store) {
            if (entry.resetAt <= time) {
                store.delete(ip);
            }
        }
        nextSweepAt = time + windowMs;
    };

    const limiter = (req: Request, res: Response, next: NextFunction): void => {
        const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
        const time = now();

        sweep(time);

        const entry = store.get(ip);

        if (!entry || entry.resetAt <= time) {
            store.set(ip, { count: 1, resetAt: time + windowMs });
            next();

            return;
        }

        if (entry.count < maxRequests) {
            entry.count++;
            next();

            return;
        }

        res.status(429).json({ error: 'Too many requests, please try again later' });
    };

    limiter.size = () => store.size;

    return limiter;
}
