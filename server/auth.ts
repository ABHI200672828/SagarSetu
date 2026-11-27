import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db, mapUser } from './db';
import type { UserProfile, UserRole } from '../src/shared/types';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const COOKIE_NAME = 'sagar_setu_session';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Initialize firebase-admin strictly for verifyIdToken (needs no IAM)
let firebaseProjectId = '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    if (cfg.projectId && cfg.projectId !== 'remixed-project-id') {
      firebaseProjectId = cfg.projectId;
      if (!getApps().length) {
        initializeApp({ projectId: firebaseProjectId });
      }
    }
  }
} catch {
  // Optional if config missing during offline tests
}

export async function verifyFirebaseToken(idToken: string): Promise<{
  uid: string;
  email: string;
  name: string;
} | null> {
  if (!firebaseProjectId) return null;
  try {
    const app = getApps().length ? getApp() : initializeApp({ projectId: firebaseProjectId });
    const decoded = await getAuth(app).verifyIdToken(idToken);
    if (!decoded.email) return null;
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name || decoded.email.split('@')[0],
    };
  } catch {
    return null;
  }
}

interface SessionPayload {
  uid: string;
  role: UserRole;
  exp: number;
}

export function signSessionToken(user: UserProfile): string {
  const payload: SessionPayload = {
    uid: user.id,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.uid || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAge = Math.floor(TOKEN_TTL_MS / 1000);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
}

export function extractAuthenticatedUser(req: Request): UserProfile | null {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  let usedCookie = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (
    req.method === 'GET' &&
    req.path === '/events' &&
    typeof req.query?.token === 'string' &&
    req.query.token.trim()
  ) {
    token = req.query.token.trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[COOKIE_NAME]) {
      token = cookies[COOKIE_NAME];
      usedCookie = true;
    }
  }

  if (!token) return null;

  // CSRF defense when relying solely on cookie for state-changing requests
  if (usedCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const xrw = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    const originMatchesHost = origin && host && (() => {
      try {
        return new URL(origin).host === host;
      } catch {
        return false;
      }
    })();
    if (xrw !== 'XMLHttpRequest' && !originMatchesHost) {
      return null;
    }
  }

  const payload = verifySessionToken(token);
  if (!payload) return null;

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.uid) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return mapUser(row);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const user = extractAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role) && req.user.role !== 'admin') {
      res.status(403).json({
        error: `Access denied. This action requires ${roles.join(' or ')} permissions.`,
      });
      return;
    }
    next();
  };
}
