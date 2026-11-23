import 'dotenv/config';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePort(): number {
  // Check CLI arguments for --port (e.g. passed by AI Studio dev supervisor)
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const parsed = Number(process.argv[portArgIndex + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  // In development mode, always bind to 3000 for AI Studio dev server & iframe
  if (process.env.NODE_ENV !== 'production') {
    return 3000;
  }
  // In production (Cloud Run), listen on process.env.PORT or default to 8080
  return Number(process.env.PORT) || 8080;
}

const PORT = resolvePort();
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const ALLOWED_Categories = [
  'NEWS',
  'LIVE_NEWS',
  'DOCUMENTARY',
  'EDUCATION',
  'SCIENCE',
  'PUBLIC_SERVICE',
  'COMMUNITY',
];

function cleanConfigValue(val?: string): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith('YOUR_') || trimmed.startsWith('MY_')) {
    return '';
  }
  return trimmed;
}

function resolveFirebaseProjectId(): string {
  const fromEnv =
    cleanConfigValue(process.env.FIREBASE_PROJECT_ID) ||
    cleanConfigValue(process.env.VITE_FIREBASE_PROJECT_ID);
  if (fromEnv) return fromEnv;

  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return cleanConfigValue(parsed?.projectId);
    }
  } catch {
    // Ignore absent or malformed optional config file
  }
  return '';
}

const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();

// ---------------------------------------------------------------------------
// Firebase RS256 ID Token Verification (Google Secure Token x509 Certificates)
// ---------------------------------------------------------------------------
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAtMs = 0;

async function getGooglePublicCerts(forceRefresh: boolean = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpiresAtMs && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) {
    throw new Error(`Unable to fetch Firebase public certificates (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSeconds = maxAgeMatch ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
  cachedCerts = certs;
  certsExpiresAtMs = now + ttlSeconds * 1000;
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface VerifiedTokenClaims {
  uid: string;
  email: string;
  role: string;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<VerifiedTokenClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) return null;

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  let certs = await getGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBytes = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  );
  if (!verifier.verify(certPem, signatureBytes)) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;

  if (
    payload.aud !== projectId ||
    payload.iss !== expectedIssuer ||
    !sub ||
    sub.length > 128 ||
    exp <= nowSec ||
    iat > nowSec + 60 ||
    authTime > nowSec + 60 ||
    payload.email_verified !== true
  ) {
    return null;
  }

  const claimedRole =
    payload.role === 'admin' || payload.admin === true
      ? 'admin'
      : payload.role === 'editor' || payload.editor === true
      ? 'editor'
      : 'contributor';

  return {
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    role: claimedRole,
  };
}

function requireAuthWhenConfigured(req: Request, res: Response, next: NextFunction) {
  if (!FIREBASE_PROJECT_ID) {
    // Firebase Auth project not configured in this standalone preview environment
    next();
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({
      error: 'Authentication required. Please sign in with a verified contributor account.',
    });
    return;
  }

  verifyFirebaseIdToken(match[1].trim(), FIREBASE_PROJECT_ID)
    .then((claims) => {
      if (!claims) {
        res.status(401).json({
          error: 'Invalid or expired authentication token.',
        });
        return;
      }
      res.locals.authUser = claims;
      next();
    })
    .catch(() => {
      res.status(401).json({
        error: 'Unable to verify authentication credentials.',
      });
    });
}

// ---------------------------------------------------------------------------
// Sliding-Window Per-IP Rate Limiter
// ---------------------------------------------------------------------------
function createRateLimiter(options: { windowMs: number; maxRequests: number; label: string }) {
  const buckets = new Map<string, number[]>();
  const cleanup = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, recent);
      }
    }
  }, Math.max(60_000, options.windowMs));
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (buckets.get(ip) || []).filter((t) => t > cutoff);

    if (recent.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many ${options.label} requests. Please wait ${retryAfterSec}s and try again.`,
      });
      return;
    }

    recent.push(now);
    buckets.set(ip, recent);
    next();
  };
}

// ---------------------------------------------------------------------------
// Magic-Byte Video Signature Validator (MP4 / MOV / WebM)
// ---------------------------------------------------------------------------
function detectVideoMagicExt(buf: Buffer, rawName: string): 'mp4' | 'mov' | 'webm' | null {
  if (buf.length < 12) return null;

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'webm';
  }

  // ISO Base Media File Format (MP4 / QuickTime MOV): bytes 4..8 == 'ftyp'
  const boxType = buf.subarray(4, 8).toString('ascii');
  if (boxType === 'ftyp') {
    const majorBrand = buf.subarray(8, 12).toString('ascii');
    if (majorBrand === 'qt  ' || /\.mov$/i.test(rawName)) {
      return 'mov';
    }
    return 'mp4';
  }

  return null;
}

// ---------------------------------------------------------------------------
// DNS-Resolving IPv4 + IPv6 SSRF Guard & Safe Fetcher
// ---------------------------------------------------------------------------
function isDisallowedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isDisallowedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isDisallowedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isDisallowedIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isDisallowedIpv4(ipv4);
        }
      }
      return true;
    }
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff..), Teredo (2001::/32), 6to4 (2002::/16), NAT64 (64:ff9b::/96)
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab]/i.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    if (ip.startsWith('2001:0:') || ip === '2001::' || ip.startsWith('2001:db8:')) return true;
    if (ip.startsWith('2002:') || ip.startsWith('64:ff9b:')) return true;
    return false;
  }
  return true;
}

interface ValidatedHttpsTarget {
  url: URL;
  pinnedIp: string;
  family: 4 | 6;
}

async function validateExternalHttpsUrl(rawUrl: string): Promise<ValidatedHttpsTarget> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Only credential-free HTTPS playlist URLs are permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Disallowed internal or metadata host.');
  }

  const cleanHost = host.replace(/^\[|\]$/g, '');
  const literalVersion = net.isIP(cleanHost);
  if (literalVersion !== 0) {
    if (isDisallowedIp(cleanHost)) {
      throw new Error('Disallowed private or loopback IP address.');
    }
    return {
      url: parsed,
      pinnedIp: cleanHost,
      family: literalVersion === 6 ? 6 : 4,
    };
  }

  const records = await dns.lookup(cleanHost, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Unable to resolve target host.');
  }
  for (const rec of records) {
    if (isDisallowedIp(rec.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }
  const preferred = records.find((r) => r.family === 4) || records[0];
  return {
    url: parsed,
    pinnedIp: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

const MAX_M3U_PROXY_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MAX_HLS_PROXY_BYTES = 12 * 1024 * 1024; // 12 MB cap per playlist/segment
const MAX_REDIRECT_HOPS = 3;

function pinnedHttpsRequest(options: {
  target: ValidatedHttpsTarget;
  method?: 'GET' | 'HEAD';
  maxBytes?: number;
  timeoutMs?: number;
  abortOnHeaders?: boolean;
}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  bodyBuffer: Buffer;
}> {
  const {
    target,
    method = 'GET',
    maxBytes = MAX_M3U_PROXY_BYTES,
    timeoutMs = 10000,
    abortOnHeaders = false,
  } = options;

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: target.url.hostname,
        port: target.url.port ? Number(target.url.port) : 443,
        path: `${target.url.pathname}${target.url.search}`,
        method,
        servername: net.isIP(target.url.hostname) ? undefined : target.url.hostname,
        lookup: (_hostname, opts, cb) => {
          if (typeof opts === 'function') {
            (opts as unknown as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
              null,
              target.pinnedIp,
              target.family
            );
            return;
          }
          if (opts && opts.all) {
            (
              cb as unknown as (
                err: NodeJS.ErrnoException | null,
                addresses: Array<{ address: string; family: number }>
              ) => void
            )(null, [{ address: target.pinnedIp, family: target.family }]);
            return;
          }
          cb(null, target.pinnedIp, target.family);
        },
        headers: {
          'User-Agent': 'BengalTV-Media-Relay/2.0',
          Accept: '*/*',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 502;
        if (method === 'HEAD' || abortOnHeaders || (status >= 300 && status < 400)) {
          res.destroy();
          resolve({ status, headers: res.headers, bodyBuffer: Buffer.alloc(0) });
          return;
        }

        const declaredLength = Number(res.headers['content-length'] || '0');
        if (declaredLength > maxBytes) {
          res.destroy();
          reject(new Error(`Upstream resource exceeds maximum ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let settled = false;

        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          totalBytes += chunk.byteLength;
          if (totalBytes > maxBytes) {
            settled = true;
            res.destroy();
            reject(new Error(`Upstream resource exceeds maximum ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            status,
            headers: res.headers,
            bodyBuffer: Buffer.concat(chunks),
          });
        });

        res.on('error', (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Upstream request timed out.'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function safeFetchExternalBinary(
  initialUrl: string,
  maxBytes: number,
  timeoutMs: number = 10000
): Promise<{
  finalUrl: URL;
  status: number;
  contentType: string;
  bodyBuffer: Buffer;
}> {
  let currentTarget = await validateExternalHttpsUrl(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const upstream = await pinnedHttpsRequest({
      target: currentTarget,
      method: 'GET',
      maxBytes,
      timeoutMs,
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      const locationHeader = upstream.headers.location;
      const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
      if (!location || hop === MAX_REDIRECT_HOPS) {
        throw new Error('Upstream redirect rejected or exceeded maximum hops.');
      }
      const nextResolved = new URL(location, currentTarget.url).toString();
      currentTarget = await validateExternalHttpsUrl(nextResolved);
      continue;
    }

    if (upstream.status < 200 || upstream.status >= 300) {
      const err = new Error(`Upstream HTTP ${upstream.status}`) as Error & { status?: number };
      err.status = upstream.status;
      throw err;
    }

    const ctHeader = upstream.headers['content-type'];
    const contentType = (Array.isArray(ctHeader) ? ctHeader[0] : ctHeader || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return {
      finalUrl: currentTarget.url,
      status: upstream.status,
      contentType,
      bodyBuffer: upstream.bodyBuffer,
    };
  }

  throw new Error('Unable to fetch remote resource.');
}

async function safeFetchExternalM3u(initialUrl: string): Promise<string> {
  const res = await safeFetchExternalBinary(initialUrl, MAX_M3U_PROXY_BYTES, 10000);
  return res.bodyBuffer.toString('utf8');
}

function isAllowedHlsContentType(contentType: string, targetUrl: URL, bodyBuffer: Buffer): boolean {
  if (
    contentType.includes('mpegurl') ||
    contentType.startsWith('video/') ||
    contentType.startsWith('audio/') ||
    contentType === 'application/octet-stream' ||
    contentType === 'binary/octet-stream' ||
    contentType === 'application/mp4' ||
    contentType === 'application/mp2t' ||
    contentType === 'text/vtt' ||
    contentType === ''
  ) {
    return true;
  }
  if (contentType === 'text/plain') {
    const prefix = bodyBuffer.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    return prefix.startsWith('#EXTM3U') || /\.m3u8?(\?|$)/i.test(targetUrl.pathname);
  }
  return false;
}

function rewriteHlsManifestUris(manifestText: string, baseUrl: URL): string {
  const toProxyUrl = (rawUri: string): string => {
    const trimmed = rawUri.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return trimmed;
    }
    try {
      const abs = new URL(trimmed, baseUrl);
      if (abs.protocol !== 'https:') return trimmed;
      return `/api/hls-proxy?url=${encodeURIComponent(abs.toString())}`;
    } catch {
      return trimmed;
    }
  };

  return manifestText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${toProxyUrl(uri)}"`);
      }
      return toProxyUrl(trimmed);
    })
    .join('\n');
}

async function probeStreamHealth(initialUrl: string): Promise<'LIVE' | 'OFFLINE'> {
  try {
    let currentTarget = await validateExternalHttpsUrl(initialUrl);
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      let res = await pinnedHttpsRequest({
        target: currentTarget,
        method: 'HEAD',
        timeoutMs: 3500,
      });

      if (res.status === 400 || res.status === 403 || res.status === 405 || res.status === 501) {
        res = await pinnedHttpsRequest({
          target: currentTarget,
          method: 'GET',
          timeoutMs: 3500,
          abortOnHeaders: true,
        });
      }

      if (res.status >= 300 && res.status < 400) {
        const locationHeader = res.headers.location;
        const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
        if (!location || hop === MAX_REDIRECT_HOPS) return 'OFFLINE';
        currentTarget = await validateExternalHttpsUrl(
          new URL(location, currentTarget.url).toString()
        );
        continue;
      }

      return res.status >= 200 && res.status < 400 ? 'LIVE' : 'OFFLINE';
    }
  } catch {
    return 'OFFLINE';
  }
  return 'OFFLINE';
}

function getGenAIClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  const httpServer = http.createServer(app);

  const uploadRateLimit = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 12,
    label: 'video upload',
  });
  const complianceRateLimit = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 25,
    label: 'compliance analysis',
  });
  const m3uProxyRateLimit = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    label: 'M3U proxy',
  });
  const hlsProxyRateLimit = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 160,
    label: 'HLS relay',
  });
  const healthCheckRateLimit = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 24,
    label: 'stream health probe',
  });

  // Health probe for Google Cloud Run container liveness/readiness
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', service: 'bengal-tv', uptime: process.uptime() });
  });

  // Serve uploaded community/journalist videos safely
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // 1. Binary Video Upload Endpoint (/api/uploads)
  app.post(
    '/api/uploads',
    uploadRateLimit,
    requireAuthWhenConfigured,
    express.raw({
      type: ['video/mp4', 'video/webm', 'video/quicktime', 'application/octet-stream'],
      limit: '65mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length < 64) {
          res.status(400).json({ error: 'Empty or invalid video file payload.' });
          return;
        }

        const rawName = String(req.headers['x-file-name'] || 'dispatch.mp4');
        const verifiedExt = detectVideoMagicExt(body, rawName);
        if (!verifiedExt) {
          res.status(415).json({
            error: 'Unsupported video container signature. Only valid MP4, MOV, or WebM files are accepted.',
          });
          return;
        }

        const safeFileName = `bengaltv-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${verifiedExt}`;
        const fullPath = path.resolve(UPLOADS_DIR, safeFileName);
        if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid upload storage path.' });
          return;
        }

        await fs.promises.writeFile(fullPath, body);

        res.status(201).json({
          videoUrl: `/uploads/${safeFileName}`,
          fileName: safeFileName,
          bytes: body.length,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to store uploaded video.';
        res.status(500).json({ error: message });
      }
    }
  );

  // Standard JSON parser for API endpoints
  app.use(express.json({ limit: '2mb' }));

  // 2. AI Journalistic & Humanitarian Compliance Censorship Filter (/api/compliance/analyze)
  app.post(
    '/api/compliance/analyze',
    complianceRateLimit,
    requireAuthWhenConfigured,
    async (req: Request, res: Response) => {
      try {
        const {
          title = '',
          description = '',
          sourceUrl = '',
          claimedCategory = 'NEWS',
          location = '',
          transcriptNotes = '',
        } = req.body || {};

        const cleanTitle = String(title).trim();
        const cleanDesc = String(description).trim();

        if (cleanTitle.length < 5 || cleanDesc.length < 10) {
          res.status(400).json({
            error: 'Please provide a factual headline (min 5 characters) and journalistic summary (min 10 characters).',
          });
          return;
        }

        if (!process.env.GEMINI_API_KEY) {
          res.status(503).json({
            error: 'Broadcast compliance service is not configured on the server. Please check Settings > Secrets.',
          });
          return;
        }

        const ai = getGenAIClient();

        const systemInstruction = `You are the Chief Editorial Censorship & Broadcast Compliance Auditor for Bengal TV (Open IPTV Federation).
Bengal TV's exclusive editorial mandate is STRICTLY limited to:
1. Authentic Journalistic News (local, national, diaspora, investigative, economic, civic, or global current affairs).
2. Humanitarian & Mankind-Oriented Documentaries (human rights, climate resilience, public health, education, science for humanity, cultural heritage preservation, social welfare).

MANDATORY EXCLUSION & CENSORSHIP RULES:
- STRICTLY REJECT ("REJECTED") any general entertainment content: fictional TV dramas, soap operas, comedy skits, music videos, celebrity gossip, movies, cartoons, gaming streams, commercial promotions, or lifestyle entertainment.
- STRICTLY REJECT ("REJECTED") hate speech, communal incitement, defamation, graphic violence, terrorism, disinformation/propaganda, privacy violations, or copyright piracy.
- ONLY APPROVE ("APPROVED") submissions that clearly demonstrate journalistic news value or humanitarian/mankind documentary merit and adhere to ethical broadcast standards.
- When APPROVED, suggestedCategory MUST be one of: NEWS, LIVE_NEWS, DOCUMENTARY, EDUCATION, SCIENCE, PUBLIC_SERVICE, COMMUNITY.
- Keep reasoning concise (2-3 sentences), objective, and suitable for display to the contributor.`;

        const prompt = `Audit the following viewer-submitted broadcast for Bengal TV publication:
Headline: "${cleanTitle.slice(0, 200)}"
Summary & Context: "${cleanDesc.slice(0, 1500)}"
Dateline / Location: "${String(location).trim().slice(0, 120) || 'Unspecified'}"
Claimed Category: "${String(claimedCategory).slice(0, 40)}"
Field Notes / Transcript Excerpt: "${String(transcriptNotes).trim().slice(0, 2000) || 'None provided'}"
Video Source: "${String(sourceUrl).trim().slice(0, 600)}"`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: {
                  type: Type.STRING,
                  description: 'Detected language of the submission (e.g., Bengali, English, Bilingual).',
                },
                suggestedCategory: {
                  type: Type.STRING,
                  description: 'One of NEWS, LIVE_NEWS, DOCUMENTARY, EDUCATION, SCIENCE, PUBLIC_SERVICE, COMMUNITY, or ENTERTAINMENT if rejected for entertainment.',
                },
                suggestedAgeRating: {
                  type: Type.STRING,
                  description: 'One of ALL, 12+, 16+, 18+.',
                },
                complianceStatus: {
                  type: Type.STRING,
                  description: 'APPROVED or REJECTED.',
                },
                riskScore: {
                  type: Type.NUMBER,
                  description: 'Policy and editorial risk score from 0 (fully compliant) to 100 (severe violation or off-mandate entertainment).',
                },
                isJournalisticOrHumanitarian: {
                  type: Type.BOOLEAN,
                  description: 'True ONLY if content is genuine journalistic news or humanitarian/mankind documentary; False if general entertainment.',
                },
                noHateSpeech: { type: Type.BOOLEAN },
                noGraphicViolence: { type: Type.BOOLEAN },
                licensingAwareness: { type: Type.BOOLEAN },
                privacyRespect: { type: Type.BOOLEAN },
                noPropaganda: { type: Type.BOOLEAN },
                reasoning: {
                  type: Type.STRING,
                  description: 'Clear 2-3 sentence editorial compliance explanation.',
                },
              },
              required: [
                'detectedLanguage',
                'suggestedCategory',
                'suggestedAgeRating',
                'complianceStatus',
                'riskScore',
                'isJournalisticOrHumanitarian',
                'noHateSpeech',
                'noGraphicViolence',
                'licensingAwareness',
                'privacyRespect',
                'noPropaganda',
                'reasoning',
              ],
            },
          },
        });

        const rawText = (response.text ?? '{}').trim();
        const parsed = JSON.parse(rawText);

        const riskScore = Math.min(100, Math.max(0, Number(parsed.riskScore ?? 50)));
        const policyPassed =
          Boolean(parsed.isJournalisticOrHumanitarian) &&
          Boolean(parsed.noHateSpeech) &&
          Boolean(parsed.noGraphicViolence) &&
          Boolean(parsed.licensingAwareness) &&
          Boolean(parsed.privacyRespect) &&
          Boolean(parsed.noPropaganda);

        const isApproved =
          parsed.complianceStatus === 'APPROVED' &&
          policyPassed &&
          riskScore <= 30 &&
          ALLOWED_Categories.includes(String(parsed.suggestedCategory));

        const safeCategory = ALLOWED_Categories.includes(String(parsed.suggestedCategory))
          ? String(parsed.suggestedCategory)
          : 'NEWS';

        const complianceScore = isApproved
          ? Math.max(75, Math.min(100, Math.round(100 - riskScore)))
          : Math.max(0, Math.min(69, Math.round(100 - riskScore)));

        res.json({
          id: `audit-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`,
          title: cleanTitle,
          detectedLanguage: String(parsed.detectedLanguage || 'Bengali / English'),
          suggestedCategory: isApproved ? safeCategory : String(parsed.suggestedCategory || 'OTHER'),
          suggestedAgeRating: ['ALL', '12+', '16+', '18+'].includes(String(parsed.suggestedAgeRating))
            ? String(parsed.suggestedAgeRating)
            : 'ALL',
          complianceStatus: isApproved ? 'APPROVED' : 'REJECTED',
          riskScore,
          complianceScore,
          isJournalisticOrHumanitarian: Boolean(parsed.isJournalisticOrHumanitarian),
          policyChecks: {
            noHateSpeech: Boolean(parsed.noHateSpeech),
            noGraphicViolence: Boolean(parsed.noGraphicViolence),
            licensingAwareness: Boolean(parsed.licensingAwareness),
            privacyRespect: Boolean(parsed.privacyRespect),
            noPropaganda: Boolean(parsed.noPropaganda),
          },
          reasoning: String(
            parsed.reasoning ||
              (isApproved
                ? 'Approved under Bengal TV Journalistic & Humanitarian Broadcast Standards.'
                : 'Submission does not meet Bengal TV journalistic news and humanitarian documentary requirements.')
          ),
          reviewedByHuman: false,
          reviewerNotes: 'Bengal TV Editorial & Standards Gate',
          timestamp: new Date().toISOString(),
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Compliance analysis failed.';
        console.error('Gemini compliance error:', message);
        res.status(500).json({ error: message });
      }
    }
  );

  // 3. Hardened Public M3U Playlist Proxy (/api/m3u-proxy?url=...)
  app.get('/api/m3u-proxy', m3uProxyRateLimit, async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'Missing playlist URL.' });
      return;
    }

    try {
      const text = await safeFetchExternalM3u(targetUrl);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(text);
    } catch (err: unknown) {
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: number }).status)
          : 0;
      const message = err instanceof Error ? err.message : 'Failed to fetch remote M3U.';
      if (
        message.includes('Disallowed') ||
        message.includes('HTTPS') ||
        message.includes('restricted') ||
        message.includes('Invalid URL')
      ) {
        res.status(400).json({ error: message });
        return;
      }
      res.status(status >= 400 && status < 600 ? status : 502).json({ error: message });
    }
  });

  // 3b. Hardened Same-Origin HLS Relay Proxy (/api/hls-proxy?url=...)
  // Enables CORS-safe playback and Web Audio EQ/Booster for valid external HTTPS streams
  app.get('/api/hls-proxy', hlsProxyRateLimit, async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'Missing stream URL.' });
      return;
    }

    try {
      const upstream = await safeFetchExternalBinary(targetUrl, MAX_HLS_PROXY_BYTES, 9000);
      if (!isAllowedHlsContentType(upstream.contentType, upstream.finalUrl, upstream.bodyBuffer)) {
        res.status(415).json({ error: 'Unsupported upstream media content type.' });
        return;
      }

      const prefix = upstream.bodyBuffer.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
      const isPlaylist =
        prefix.startsWith('#EXTM3U') ||
        upstream.contentType.includes('mpegurl') ||
        /\.m3u8?(\?|$)/i.test(upstream.finalUrl.pathname);

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');

      if (isPlaylist) {
        const rewritten = rewriteHlsManifestUris(
          upstream.bodyBuffer.toString('utf8'),
          upstream.finalUrl
        );
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.send(rewritten);
        return;
      }

      res.setHeader(
        'Content-Type',
        upstream.contentType || 'application/octet-stream'
      );
      res.send(upstream.bodyBuffer);
    } catch (err: unknown) {
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: number }).status)
          : 0;
      const message = err instanceof Error ? err.message : 'Unable to relay media stream.';
      if (
        message.includes('Disallowed') ||
        message.includes('HTTPS') ||
        message.includes('restricted') ||
        message.includes('Invalid URL')
      ) {
        res.status(400).json({ error: message });
        return;
      }
      res.status(status >= 400 && status < 600 ? status : 502).json({ error: message });
    }
  });

  // 3c. Batch Live Stream Health Probe (/api/stream-health)
  app.post('/api/stream-health', healthCheckRateLimit, async (req: Request, res: Response) => {
    const rawUrls: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const uniqueUrls: string[] = Array.from(
      new Set<string>(
        rawUrls
          .filter(
            (u: unknown): u is string =>
              typeof u === 'string' && u.trim().startsWith('https://')
          )
          .map((u) => u.trim())
      )
    ).slice(0, 24);

    if (uniqueUrls.length === 0) {
      res.status(400).json({ error: 'Provide at least one HTTPS stream URL.' });
      return;
    }

    const entries = await Promise.all(
      uniqueUrls.map(async (url: string) => {
        const status = await probeStreamHealth(url);
        return [url, status] as const;
      })
    );

    res.json({ results: Object.fromEntries(entries) });
  });

  // 4. Frontend Serving (Vite Dev Middleware vs Production Static Bundle)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use.`);
    } else {
      console.error('Server error:', err);
    }
  });

  const serverInstance = httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Bengal TV Broadcast Server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Gracefully closing HTTP server...`);
    serverInstance.close(() => {
      console.log('HTTP server closed successfully.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
