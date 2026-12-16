/**
 * Turns the TRUST_PROXY environment variable into a value for Express's
 * 'trust proxy' setting, which decides whether req.ip comes from X-Forwarded-For.
 *
 * - unset or empty: 'loopback', for the usual setup with Nginx on the same host
 * - 'true' / 'false': trust every proxy / no proxy
 * - a number: trust that many hops
 * - anything else: passed through, e.g. 'loopback, 172.17.0.1' or 'uniquelocal'
 *
 * See https://expressjs.com/en/guide/behind-proxies.html.
 */
export function parseTrustProxy(value: string | undefined): boolean | number | string {
    const trimmed = value?.trim();

    if (!trimmed) {
        return 'loopback';
    }

    if (trimmed === 'true') {
        return true;
    }

    if (trimmed === 'false') {
        return false;
    }

    if (/^\d+$/.test(trimmed)) {
        return Number(trimmed);
    }

    return trimmed;
}
