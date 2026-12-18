import { generateKeyPairSync } from 'crypto';
import express from 'express';
import fs from 'fs';
import type { Server } from 'http';
import jwt from 'jsonwebtoken';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fss-upload-test-'));
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

let server: Server;
let baseUrl: string;

const token = (): string => jwt.sign({
    aud: 'file-sharing',
    iss: 'prosody',
    sub: 'tenant',
    meeting_id: 'room',
    context: { user: { id: 'user' }, features: { 'file-upload': true } }
}, privateKey.export({ type: 'pkcs8', format: 'pem' }), { algorithm: 'RS256' });

/**
 * Uploads a file of the given type and size to the documents router.
 */
async function upload(fileName: string, type: string, size: number) {
    const form = new FormData();

    form.append('metadata', JSON.stringify({ conferenceFullName: 'room@conference', fileSize: size, timestamp: 1 }));
    form.append('file', new Blob([ new Uint8Array(size) ], { type }), fileName);

    const res = await fetch(`${baseUrl}/v1/documents/sessions/room/files`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token()}` },
        body: form
    });

    return {
        status: res.status,
        contentType: res.headers.get('content-type'),
        body: await res.text()
    };
}

beforeAll(async () => {
    // auth.ts and presignedUrl.ts read their configuration when they are imported.
    const keyPath = path.join(tmpDir, 'public.pem');

    fs.writeFileSync(keyPath, publicKey.export({ type: 'spki', format: 'pem' }));
    process.env.JWT_PUBLIC_KEY_PATH = keyPath;
    process.env.PRESIGNED_URL_SECRET = 'test-secret';
    process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');

    const { default: documentRoutes } = await import('./documents');
    const app = express();

    app.use('/v1/documents', documentRoutes);
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
    server?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('POST /sessions/:sessionId/files errors', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('still accepts an allowed file', async () => {
        const res = await upload('notes.txt', 'text/plain', 10);

        expect(res.status).toBe(200);
        expect(JSON.parse(res.body)).toHaveProperty('fileId');
    });

    it('answers a file type that is not allowed with 415 JSON', async () => {
        const res = await upload('archive.zip', 'application/zip', 10);

        expect(res.status).toBe(415);
        expect(res.contentType).toMatch(/application\/json/);
        expect(JSON.parse(res.body)).toEqual({ error: 'File type not allowed' });
    });

    it('answers a file over the limit with 413 JSON', async () => {
        const res = await upload('big.pdf', 'application/pdf', (10 * 1024 * 1024) + 1);

        expect(res.status).toBe(413);
        expect(res.contentType).toMatch(/application\/json/);
        expect(JSON.parse(res.body).error).toMatch(/too large/);
    });

    it('answers an unexpected file field with 400 JSON', async () => {
        const form = new FormData();

        form.append('attachment', new Blob([ 'x' ], { type: 'text/plain' }), 'x.txt');

        const res = await fetch(`${baseUrl}/v1/documents/sessions/room/files`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token()}` },
            body: form
        });

        expect(res.status).toBe(400);
        expect(res.headers.get('content-type')).toMatch(/application\/json/);
    });

    it('never sends a stack trace', async () => {
        for (const res of [
            await upload('archive.zip', 'application/zip', 10),
            await upload('big.pdf', 'application/pdf', (10 * 1024 * 1024) + 1)
        ]) {
            expect(res.body).not.toMatch(/at .*\.(js|ts):\d+/);
            expect(res.body).not.toMatch(/<html/i);
        }
        expect(consoleError).not.toHaveBeenCalled();
    });
});
