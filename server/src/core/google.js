// Google OAuth 2.0 + OpenID Connect (Authorization Code flow with PKCE, state and nonce).
// Uses Node's built-in crypto and fetch — no extra dependencies and no external client script,
// so the strict Content Security Policy stays intact.
import crypto from 'node:crypto';
import { config } from '../config.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const HOST = /^([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/i;

export const OAUTH_COOKIE = 'krik_oauth';
const OAUTH_MAX_AGE_S = 600;

let jwksCache = { keys: [], expiresAt: 0 };

export const googleConfigured = () => Boolean(config.google);

/** Only allow same-site relative paths as post-login redirect targets. */
export function safeNext(raw) {
  if (typeof raw !== 'string' || raw.length > 200) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\r\n]/.test(raw)) return '/';
  return raw;
}

export function callbackUrl(req) {
  if (config.google?.redirectUri) return config.google.redirectUri;
  if (config.appUrl) return `${config.appUrl.replace(/\/$/, '')}/api/auth/google/callback`;
  const host = HOST.test(req.headers.host ?? '') ? req.headers.host : `localhost:${config.port}`;
  const proto = config.production || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${host}/api/auth/google/callback`;
}

export function createOAuthState() {
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { state, nonce, verifier, challenge };
}

const sign = (payload) => crypto.createHmac('sha256', config.jwtSecret).update(payload).digest('base64url');

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function encodeOAuthCookie(data) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + OAUTH_MAX_AGE_S * 1000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function decodeOAuthCookie(raw) {
  if (typeof raw !== 'string') return null;
  const dot = raw.indexOf('.');
  if (dot < 1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, sign(payload))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setOAuthCookie(res, value) {
  const attrs = ['Path=/api/auth/google', 'HttpOnly', 'SameSite=Lax', `Max-Age=${OAUTH_MAX_AGE_S}`, config.production && 'Secure']
    .filter(Boolean).join('; ');
  res.append('Set-Cookie', `${OAUTH_COOKIE}=${value}; ${attrs}`);
}

export function clearOAuthCookie(res) {
  const attrs = ['Path=/api/auth/google', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0', config.production && 'Secure']
    .filter(Boolean).join('; ');
  res.append('Set-Cookie', `${OAUTH_COOKIE}=; ${attrs}`);
}

export function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

export function buildGoogleAuthUrl({ redirectUri, state, nonce, challenge }) {
  if (!config.google) throw new Error('Google sign-in is not configured');
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${AUTH_URL}?${params}`;
}

export async function exchangeGoogleCode({ code, redirectUri, verifier }) {
  if (!config.google) throw new Error('Google sign-in is not configured');
  const body = new URLSearchParams({
    code,
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.id_token !== 'string') {
    throw new Error('Google token exchange failed');
  }
  return data.id_token;
}

async function fetchJwks(force = false) {
  if (!force && jwksCache.keys.length && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error('Could not load Google signing keys');
  const data = await res.json();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  jwksCache = { keys: Array.isArray(data.keys) ? data.keys : [], expiresAt: Date.now() + Math.min(maxAge, 86_400) * 1000 };
  return jwksCache.keys;
}

const decodePart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/**
 * Verifies an RS256 Google ID token against Google's published JWKS and expected claims.
 * @param {string} idToken
 * @param {{ expectedNonce?: string, clientId?: string }} [options]
 */
export async function verifyGoogleIdToken(idToken, { expectedNonce, clientId = config.google?.clientId } = {}) {
  const parts = String(idToken).split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodePart(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Unsupported Google ID token algorithm');

  let keys = await fetchJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('Google signing key not found');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    Buffer.from(sigB64, 'base64url'),
  );
  if (!ok) throw new Error('Invalid Google ID token signature');

  const claims = decodePart(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!ISSUERS.has(claims.iss)) throw new Error('Invalid Google ID token issuer');
  if (claims.aud !== clientId) throw new Error('Invalid Google ID token audience');
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) throw new Error('Google ID token expired');
  if (expectedNonce && !safeEqual(claims.nonce, expectedNonce)) throw new Error('Invalid Google ID token nonce');
  if (!claims.email_verified || typeof claims.email !== 'string' || typeof claims.sub !== 'string') {
    throw new Error('Google account email is not verified');
  }

  return {
    sub: claims.sub,
    email: claims.email.trim().toLowerCase(),
    name: typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : claims.email.split('@')[0],
  };
}
