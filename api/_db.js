/**
 * ============================================================================
 * COFTAH ACREDITADOS - UTILIDADES DE SERVIDOR Y CONEXIÓN NEON (api/_db.js)
 * Variables de entorno requeridas en Vercel:
 *   - DATABASE_URL : Cadena de conexión de Neon PostgreSQL (Pooled)
 *   - AUTH_SECRET  : Clave secreta larga para firmar tokens de sesión (>= 16 chars)
 * ============================================================================
 */

import crypto from "crypto";
import { neon } from "@neondatabase/serverless";

const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 horas de sesión

function cleanEnvValue(raw) {
  if (!raw) return "";
  let val = String(raw).trim();
  // Quitar prefijo accidental 'psql ' si se copió completo desde Neon
  if (val.toLowerCase().startsWith("psql ")) {
    val = val.slice(5).trim();
  }
  // Quitar comillas simples o dobles alrededor
  if (
    (val.startsWith("'") && val.endsWith("'")) ||
    (val.startsWith('"') && val.endsWith('"'))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function getSql() {
  const url = cleanEnvValue(process.env.DATABASE_URL);
  if (!url) {
    throw new Error("ENV_MISSING: DATABASE_URL no está configurada en Vercel.");
  }
  if (!url.startsWith("postgres://") && !url.startsWith("postgresql://")) {
    throw new Error("ENV_INVALID: DATABASE_URL debe iniciar con postgresql:// o postgres://.");
  }
  return neon(url);
}

function getAuthSecret() {
  const secret = cleanEnvValue(process.env.AUTH_SECRET);
  if (!secret) {
    throw new Error("ENV_MISSING: AUTH_SECRET no está configurada en Vercel.");
  }
  if (secret.length < 16) {
    throw new Error("ENV_INVALID: AUTH_SECRET debe tener al menos 16 caracteres.");
  }
  return secret;
}

// ============================================================================
// RESPUESTAS HTTP Y LECTURA SEGURA DEL BODY
// ============================================================================
export function sendJson(res, statusCode, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.status(statusCode).end(JSON.stringify(payload));
}

export function parseJsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch (_) {
    return {};
  }
}

// ============================================================================
// TOKENS DE SESIÓN FIRMADOS CON HMAC-SHA256 (SIN DEPENDENCIAS EXTERNAS)
// ============================================================================
function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

export function signToken(user) {
  const secret = getAuthSecret();
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      rol: user.rol,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS
    })
  );

  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${signingInput}.${signature}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  const secret = getAuthSecret();
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.exp || decoded.exp < now) {
      return null;
    }
    return {
      id: decoded.sub,
      email: decoded.email,
      rol: decoded.rol
    };
  } catch (_) {
    return null;
  }
}

export function getBearerToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || "";
  if (!authHeader.startsWith("Bearer ")) return "";
  return authHeader.slice(7).trim();
}

export function requireAuth(req, res, allowedRoles = []) {
  const token = getBearerToken(req);
  const user = verifyToken(token);
  if (!user) {
    sendJson(res, 401, { error: "Sesión no válida o expirada. Inicie sesión nuevamente." });
    return null;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.rol)) {
    sendJson(res, 403, { error: "No posee los permisos requeridos para esta operación." });
    return null;
  }

  return user;
}

// ============================================================================
// INTERRUPTOR MAESTRO (KILL SWITCH EN SERVIDOR)
// ============================================================================
const DEFAULT_CONTROL = {
  estado: "ONLINE",
  titulo_bloqueo: "Plataforma Temporalmente Suspendida",
  mensaje_bloqueo:
    "El portal de validación y emisión de credenciales de COFTAH ACREDITADOS se encuentra temporalmente deshabilitado por mantenimiento o actualización administrativa.",
  codigo_error: "SYS_DEV_LOCK_503",
  actualizado_en: new Date().toISOString()
};

export async function getSystemControl(sql) {
  const rows = await sql`
    SELECT estado, titulo_bloqueo, mensaje_bloqueo, codigo_error, actualizado_en
    FROM sistema_control
    WHERE id = 1
    LIMIT 1
  `;
  return rows[0] || DEFAULT_CONTROL;
}

export async function ensureSystemOnline(sql, res) {
  const config = await getSystemControl(sql);
  const isOnline = String(config.estado || "ONLINE").toUpperCase() === "ONLINE";
  if (!isOnline) {
    sendJson(res, 503, {
      error: "Sistema fuera de línea.",
      config
    });
    return false;
  }
  return true;
}

// ============================================================================
// UTILIDADES DE PARTICIPANTES Y CÉDULAS EN SERVIDOR
// ============================================================================
export function normalizeCedula(raw) {
  if (!raw) return "";
  let cleaned = String(raw).trim().toUpperCase().replace(/[\s.]+/g, "");
  if (/^\d+$/.test(cleaned)) {
    cleaned = `V-${cleaned}`;
  } else if (/^[VEJP]\d+$/.test(cleaned)) {
    cleaned = `${cleaned.charAt(0)}-${cleaned.slice(1)}`;
  }
  return cleaned;
}

export function generateParticipantHash(nombre) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let randomPart = "";
  for (let i = 0; i < bytes.length; i++) {
    randomPart += chars[bytes[i] % chars.length];
  }
  const initials =
    String(nombre || "XX")
      .trim()
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase())
      .join("")
      .replace(/[^A-Z]/g, "")
      .substring(0, 2) || "CF";
  return `COF-${randomPart}-${initials}`;
}
