import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashSessionToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
}

export interface ValidatedMediaFile {
  valid: boolean;
  detectedMime?: string;
  extension?: string;
  error?: string;
}

/**
 * Validates image file buffers by inspecting actual magic bytes (not trusting client MIME/extension).
 * Supports JPG/JPEG, PNG, and WebP.
 */
export function validateImageBuffer(buffer: Buffer, maxSizeBytes: number): ValidatedMediaFile {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, error: 'Uploaded image file is empty.' };
  }
  if (buffer.length > maxSizeBytes) {
    return {
      valid: false,
      error: `Image exceeds the maximum allowed size of ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB.`,
    };
  }
  if (buffer.length < 12) {
    return { valid: false, error: 'File is too small to be a valid image.' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, detectedMime: 'image/jpeg', extension: '.jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { valid: true, detectedMime: 'image/png', extension: '.png' };
  }
  // WebP: RIFF .... WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, detectedMime: 'image/webp', extension: '.webp' };
  }

  return {
    valid: false,
    error: 'Unsupported image content. Only valid JPEG, PNG, and WebP files are accepted.',
  };
}

/**
 * Validates video file buffers using magic bytes (MP4, WebM, QuickTime MOV).
 */
export function validateVideoBuffer(buffer: Buffer, maxSizeBytes: number): ValidatedMediaFile {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, error: 'Uploaded video file is empty.' };
  }
  if (buffer.length > maxSizeBytes) {
    return {
      valid: false,
      error: `Video exceeds the maximum allowed size of ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB.`,
    };
  }
  if (buffer.length < 12) {
    return { valid: false, error: 'File is too small to be a valid video.' };
  }

  // WebM / EBML: 1A 45 DF A3
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { valid: true, detectedMime: 'video/webm', extension: '.webm' };
  }

  // ISO Base Media (MP4 / MOV): bytes 4..8 == 'ftyp' or 'moov' / 'wide' / 'mdat'
  const boxType = buffer.subarray(4, 8).toString('ascii');
  if (boxType === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') {
      return { valid: true, detectedMime: 'video/quicktime', extension: '.mov' };
    }
    return { valid: true, detectedMime: 'video/mp4', extension: '.mp4' };
  }
  if (boxType === 'moov' || boxType === 'wide') {
    return { valid: true, detectedMime: 'video/quicktime', extension: '.mov' };
  }

  return {
    valid: false,
    error: 'Unsupported video content. Only valid MP4, WebM, and MOV video containers are accepted.',
  };
}

export function getUploadsBaseDir(): string {
  const baseDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o750 });
  }
  return baseDir;
}

export function saveUploadedBuffer(buffer: Buffer, extension: string): string {
  const safeExt = /^\.[a-z0-9]{2,5}$/.test(extension) ? extension : '.bin';
  const storedFilename = `${crypto.randomUUID()}${safeExt}`;
  const baseDir = getUploadsBaseDir();
  const targetPath = path.resolve(baseDir, storedFilename);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new Error('Blocked unsafe upload path.');
  }
  fs.writeFileSync(targetPath, buffer, { mode: 0o640 });
  return storedFilename;
}

export function resolveSafeUploadPath(storedFilename: string): string | null {
  if (!storedFilename || !/^[a-zA-Z0-9._-]+$/.test(storedFilename)) {
    return null;
  }
  const baseDir = getUploadsBaseDir();
  const resolved = path.resolve(baseDir, storedFilename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

export function sanitizeDisplayFilename(originalName: string): string {
  const base = path.basename(originalName || 'upload');
  return base.replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'upload';
}

/**
 * Neutralizes spreadsheet formula injection (CSV Injection) and properly RFC-4180 quotes cells.
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Lightweight in-memory sliding-window rate limiter per IP + route bucket.
 */
export function createRateLimiter(options: { windowMs: number; maxRequests: number; label: string }) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.label}:${ip}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const timestamps = (buckets.get(key) ?? []).filter((ts) => ts > windowStart);

    if (timestamps.length >= options.maxRequests) {
      res.status(429).json({
        error: `Too many requests on ${options.label}. Please wait a moment and try again.`,
      });
      return;
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    next();
  };
}

export function logEvent(level: 'info' | 'warn' | 'error', event: string, details?: Record<string, unknown>) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(details ?? {}),
  };
  if (level === 'error') {
    console.error(JSON.stringify(payload));
  } else {
    console.log(JSON.stringify(payload));
  }
}
