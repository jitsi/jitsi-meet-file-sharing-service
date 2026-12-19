import { NextFunction, Request, Response } from 'express';
import multer from 'multer';

import { FileTypeNotAllowedError, MAX_UPLOAD_SIZE } from '../utils/multer';

/**
 * Error handler for the document routes. Multer reports a rejected upload by
 * passing an error to next(), which Express would otherwise answer with a 500
 * HTML page (with the stack trace unless NODE_ENV is production).
 */
export function handleUploadError(err: unknown, req: Request, res: Response, next: NextFunction): void {
    if (res.headersSent) {
        next(err);

        return;
    }

    if (err instanceof FileTypeNotAllowedError) {
        res.status(415).json({ error: 'File type not allowed' });

        return;
    }

    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({ error: `File too large, the limit is ${MAX_UPLOAD_SIZE} bytes` });

            return;
        }

        res.status(400).json({ error: `Invalid upload: ${err.message}` });

        return;
    }

    console.error(`${req.method} ${req.originalUrl} error:`, err);
    res.status(500).json({ error: 'Internal server error' });
}
