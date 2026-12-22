import crypto from "node:crypto";
import { HttpError, getClientIp, getHeader } from "./http.mjs";

const TOKEN_TTL_SECONDS = 43200;
const RATE_WINDOW_MS = 300 * 1000;
const RATE_MAX_FAILURES = 5;
const authHeader = { "www-authenticate": "Bearer" };

const failedAttemptsByIp = new Map();

function sha256(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest();
}

export function resetRateLimit() {
  failedAttemptsByIp.clear();
}

export function requireConfiguredSecrets() {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (!password || !String(password).trim() || !secret || String(secret).length < 32) {
    throw new HttpError(503, "Admin authentication is not configured on the server");
  }
  return { password: String(password), secret: String(secret) };
}

export function verifyPassword(provided) {
  const { password } = requireConfiguredSecrets();
  if (typeof provided !== "string") return false;
  return crypto.timingSafeEqual(sha256(provided), sha256(password));
}

function sign(payloadB64, secret) {
  return crypto.createHmac("sha256", secret).update(payloadB64, "utf8").digest("base64url");
}

export function mintToken() {
  const { secret } = requireConfiguredSecrets();
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + TOKEN_TTL_SECONDS;
  const payloadB64 = Buffer.from(JSON.stringify({ sub: "admin", iat, exp }), "utf8").toString("base64url");
  const sig = sign(payloadB64, secret);
  return { token: `v1.${payloadB64}.${sig}`, expires_in: TOKEN_TTL_SECONDS };
}

export function verifyToken(token) {
  const { secret } = requireConfiguredSecrets();
  if (typeof token !== "string") throw new HttpError(401, "Unauthorized", authHeader);
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) {
    throw new HttpError(401, "Unauthorized", authHeader);
  }
  const expected = sign(parts[1], secret);
  const gotBuf = Buffer.from(parts[2], "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (gotBuf.length !== expBuf.length || !crypto.timingSafeEqual(gotBuf, expBuf)) {
    throw new HttpError(401, "Unauthorized", authHeader);
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new HttpError(401, "Unauthorized", authHeader);
  }
  const now = Math.floor(Date.now() / 1000);
  if (
    !payload ||
    typeof payload !== "object" ||
    payload.sub !== "admin" ||
    typeof payload.exp !== "number" ||
    !Number.isInteger(payload.exp) ||
    payload.exp <= now
  ) {
    throw new HttpError(401, "Unauthorized", authHeader);
  }
  return payload;
}

export function requireAdmin(event) {
  requireConfiguredSecrets();
  const header = getHeader(event, "authorization");
  if (!header || typeof header !== "string") {
    throw new HttpError(401, "Unauthorized", authHeader);
  }
  const match = header.match(/^Bearer (\S+)$/);
  if (!match) throw new HttpError(401, "Unauthorized", authHeader);
  return verifyToken(match[1]);
}

function pruneAttempts(ip, nowMs) {
  const list = (failedAttemptsByIp.get(ip) || []).filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (list.length === 0) failedAttemptsByIp.delete(ip);
  else failedAttemptsByIp.set(ip, list);
  return list;
}

export function checkLoginThrottle(event) {
  const ip = getClientIp(event);
  const nowMs = Date.now();
  const list = pruneAttempts(ip, nowMs);
  if (list.length >= RATE_MAX_FAILURES) {
    const retryAfter = Math.max(1, Math.ceil((list[0] + RATE_WINDOW_MS - nowMs) / 1000));
    throw new HttpError(
      429,
      `Too many failed login attempts. Try again in ${retryAfter} seconds.`,
      { "retry-after": String(retryAfter) }
    );
  }
  return ip;
}

export function recordLoginFailure(ip) {
  const nowMs = Date.now();
  const list = pruneAttempts(ip, nowMs);
  list.push(nowMs);
  failedAttemptsByIp.set(ip, list);
}

export function clearLoginFailures(ip) {
  failedAttemptsByIp.delete(ip);
}
