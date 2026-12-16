import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { createRateLimiter } from './middleware/rateLimit';
import documentRoutes from './routes/documents';
import { parseTrustProxy } from './utils/trustProxy';

const app = express();
const PORT = process.env.PORT || 3000;

// Remove the default Express fingerprinting header.
app.disable('x-powered-by');

// Behind Nginx every request comes from the proxy's address. Trusting the proxy
// makes req.ip the client's address, so rate limits apply per client.
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

// Security headers applied to every response.
app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// Broad limit: 200 requests per 15 minutes for all API routes.
const apiRateLimiter = createRateLimiter({ maxRequests: 200, windowMs: 15 * 60 * 1000 });

// Tighter limit on the unauthenticated-by-JWT download endpoint.
const downloadRateLimiter = createRateLimiter({ maxRequests: 60, windowMs: 15 * 60 * 1000 });

// CORS is handled by Nginx, so disable it in Node.js
// app.use(cors());
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path} - Origin: ${req.headers.origin}`);
  next();
});

// OPTIONS requests are handled by Nginx

app.use('/v1/documents/download', downloadRateLimiter);
app.use('/v1/documents', apiRateLimiter, documentRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`File sharing service running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
});
