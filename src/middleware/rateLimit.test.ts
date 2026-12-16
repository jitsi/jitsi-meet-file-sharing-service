import express, { NextFunction, Request, Response } from 'express';
import { AddressInfo } from 'net';

import { parseTrustProxy } from '../utils/trustProxy';

import { createRateLimiter } from './rateLimit';

/**
 * Calls a limiter the way Express would and reports whether it let the request through.
 */
function hit(limiter: ReturnType<typeof createRateLimiter>, ip: string): number {
    let status = 200;
    const req = { ip } as Request;
    const res = {
        status(code: number) {
            status = code;

            return this;
        },
        json() {
            return this;
        }
    } as unknown as Response;
    const next: NextFunction = () => undefined;

    limiter(req, res, next);

    return status;
}

describe('createRateLimiter', () => {
    it('allows maxRequests per window, then answers 429', () => {
        const limiter = createRateLimiter({ maxRequests: 3, windowMs: 1000 });

        expect([ 1, 2, 3, 4 ].map(() => hit(limiter, '1.1.1.1'))).toEqual([ 200, 200, 200, 429 ]);
    });

    it('counts each IP on its own', () => {
        const limiter = createRateLimiter({ maxRequests: 1, windowMs: 1000 });

        expect(hit(limiter, '1.1.1.1')).toBe(200);
        expect(hit(limiter, '2.2.2.2')).toBe(200);
        expect(hit(limiter, '1.1.1.1')).toBe(429);
    });

    it('starts a new window once the old one ends', () => {
        let now = 0;
        const limiter = createRateLimiter({ maxRequests: 1, windowMs: 1000, now: () => now });

        expect(hit(limiter, '1.1.1.1')).toBe(200);
        expect(hit(limiter, '1.1.1.1')).toBe(429);
        now = 1000;
        expect(hit(limiter, '1.1.1.1')).toBe(200);
    });

    it('does not share counts between limiters', () => {
        // A download passes both the download limiter and the API limiter. Each one
        // must count it once, and API calls must not use up the download limit.
        const downloads = createRateLimiter({ maxRequests: 60, windowMs: 1000 });
        const api = createRateLimiter({ maxRequests: 200, windowMs: 1000 });

        for (let i = 0; i < 100; i++) {
            hit(api, '1.1.1.1');
        }

        const statuses: number[] = [];

        for (let i = 0; i < 60; i++) {
            statuses.push(hit(downloads, '1.1.1.1'));
            statuses.push(hit(api, '1.1.1.1'));
        }

        expect(statuses.every(s => s === 200)).toBe(true);
        expect(hit(downloads, '1.1.1.1')).toBe(429);
    });

    it('forgets IPs whose window has ended', () => {
        let now = 0;
        const limiter = createRateLimiter({ maxRequests: 1, windowMs: 1000, now: () => now });

        for (let i = 0; i < 50; i++) {
            hit(limiter, `10.0.0.${i}`);
        }
        expect(limiter.size()).toBe(50);

        now = 1000;
        hit(limiter, '1.1.1.1');
        expect(limiter.size()).toBe(1);
    });
});

describe('parseTrustProxy', () => {
    it('trusts loopback proxies by default', () => {
        expect(parseTrustProxy(undefined)).toBe('loopback');
        expect(parseTrustProxy('')).toBe('loopback');
    });

    it('reads booleans, hop counts and address lists', () => {
        expect(parseTrustProxy('true')).toBe(true);
        expect(parseTrustProxy('false')).toBe(false);
        expect(parseTrustProxy('2')).toBe(2);
        expect(parseTrustProxy('loopback, 172.17.0.1')).toBe('loopback, 172.17.0.1');
    });
});

describe('rate limiting behind a reverse proxy', () => {
    async function requestsThroughProxy(trustProxy: string | undefined): Promise<number[]> {
        const app = express();

        app.set('trust proxy', parseTrustProxy(trustProxy));
        app.use(createRateLimiter({ maxRequests: 1, windowMs: 60000 }));
        app.get('/', (_req, res) => {
            res.json({});
        });

        const server = app.listen(0, '127.0.0.1');

        await new Promise(resolve => server.once('listening', resolve));

        try {
            const { port } = server.address() as AddressInfo;
            const statuses: number[] = [];

            // Two different users, both reaching the service through a proxy on localhost.
            for (const client of [ '203.0.113.1', '203.0.113.2' ]) {
                const res = await fetch(`http://127.0.0.1:${port}/`, {
                    headers: { 'X-Forwarded-For': client }
                });

                statuses.push(res.status);
            }

            return statuses;
        } finally {
            server.close();
        }
    }

    it('limits each client, not the proxy', async () => {
        expect(await requestsThroughProxy(undefined)).toEqual([ 200, 200 ]);
    });

    it('puts every client in one bucket when the proxy is not trusted', async () => {
        expect(await requestsThroughProxy('false')).toEqual([ 200, 429 ]);
    });
});
