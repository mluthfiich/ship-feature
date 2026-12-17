import crypto from 'node:crypto';

const SECRET = 'fixture-secret';
const SKEW_SECONDS = 30;

export function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

// Returns the payload when signature and expiry are valid, otherwise null.
export function checkToken(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (typeof payload.exp !== 'number' || payload.exp + SKEW_SECONDS < nowSeconds) return null;
  return payload;
}

// 'expired' lets callers tell an expired token from an invalid one.
export function tokenStatus(token) {
  if (checkToken(token)) return 'valid';
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[0], 'base64url').toString('utf8'));
    const signed = signToken(payload) === token;
    return signed && typeof payload.exp === 'number' ? 'expired' : 'invalid';
  } catch {
    return 'invalid';
  }
}
