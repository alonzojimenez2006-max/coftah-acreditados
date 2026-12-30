/**
 * ============================================================================
 * COFTAH ACREDITADOS - NÚCLEO SERVERLESS Y SEGURIDAD (api/_db.js)
 * - Limpieza segura de variables de entorno (DATABASE_URL / AUTH_SECRET)
 * - Conexión Neon PostgreSQL (@neondatabase/serverless)
 * - Tokens JWT HMAC-SHA256 (12 h) con validación timingSafeEqual
 * - Caché en memoria (15 s) para sistema_control (Kill Switch)
 * ============================================================================
 */

import crypto from "crypto";
import { neon } from "@neondatabase/serverless";

const TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 horas
const SYSTEM_CONTROL_CACHE_TTL_MS = 15 * 1000; // 15 segundos

let cachedSqlClient = null;
let cachedDatabaseUrl = "";
let systemControlCache = {
  data: null,
  expiresAt: 0
};

const DEFAULT_SYSTEM_CONTROL = {
  estado: "ONLINE",
  titulo_bloqueo: "Plataforma Temporalmente Suspendida",
  mensaje_bloqueo:
    "El portal de validación de credenciales de COFTAH ACREDITADOS se encuentra temporalmente fuera de línea por mantenimiento administrativo.",
  codigo_error: "SYS_DEV_LOCK_503",
  actualizado_en: null
};

// ============================================================================
// 1. VARIABLES DE ENTORNO BLINDADAS
// ============================================================================
export function cleanEnvValue(raw) {
  let val = String(raw ?? "").trim();
  if (!val) return "";

  // Limpia prefijo accidental copiado de Neon: psql 'postgresql://...'
  if (/^psql\s+/i.test(val)) {
    val = val.replace(/^psql\s+/i, "").trim();
  }

  // Quita comillas simples o dobles envolventes repetidas
  while (
    (val.startsWith("'") && val.endsWith("'")) ||
    (val.startsWith('"') && val.endsWith('"'))
  ) {
    val = val.slice(1, -1).trim();
  }

  return val.replace(/[\r\n]+/g, "").trim();
}

function makeEnvError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function getValidatedDatabaseUrl() {
  const url = cleanEnvValue(process.env.DATABASE_URL);
  if (!url) {
    throw makeEnvError("ENV_MISSING", "Variable DATABASE_URL no configurada en Vercel.");
  }
  if (!/^postgres(ql)?:\/\//i.test(url)) {
    throw makeEnvError(
      "ENV_INVALID",
      "DATABASE_URL inválida: debe iniciar con postgresql:// o postgres://."
    );
  }
  return url;
}

function getValidatedAuthSecret() {
  const secret = cleanEnvValue(process.env.AUTH_SECRET);
  if (!secret) {
    throw makeEnvError("ENV_MISSING", "Variable AUTH_SECRET no configurada en Vercel.");
  }
  if (secret.length < 16) {
    throw makeEnvError(
      "ENV_INVALID",
      "AUTH_SECRET inválida: debe tener al menos 16 caracteres."
    );
  }
  return secret;
}

export function getSql() {
  const url = getValidatedDatabaseUrl();
  if (!cachedSqlClient || cachedDatabaseUrl !== url) {
    cachedSqlClient = neon(url);
    cachedDatabaseUrl = url;
  }
  return cachedSqlClient;
}

// ============================================================================
// 2. UTILIDADES HTTP
// ============================================================================
export function sendJson(res, statusCode, payload) {
  try {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
  } catch (_) {}

  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
  return res;
}

export function parseJsonBody(req) {
  if (!req || req.body === undefined || req.body === null) return {};
  if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function getClientIp(req) {
  const xff = req?.headers?.["x-forwarded-for"] || req?.headers?.["X-Forwarded-For"];
  if (xff) {
    const first = String(xff).split(",")[0].trim();
    if (first) return first;
  }
  const realIp = req?.headers?.["x-real-ip"] || req?.headers?.["X-Real-Ip"];
  if (realIp) return String(realIp).trim();
  return String(req?.socket?.remoteAddress || "unknown");
}

// ============================================================================
// 3. TOKENS HMAC-SHA256 (12 HORAS) Y CONTROL DE ROLES
// ============================================================================
function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const padded = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export function signToken(userPayload) {
  const secret = getValidatedAuthSecret();
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      email: String(userPayload.email || "").trim().toLowerCase(),
      rol: String(userPayload.rol || "admin").trim(),
      iat: nowSec,
      exp: nowSec + TOKEN_TTL_SECONDS
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(signingInput).digest()
  );
  return `${signingInput}.${sig}`;
}

export function verifyToken(token) {
  const secret = getValidatedAuthSecret();
  if (!token || typeof token !== "string") return null;

  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const expectedSigB64 = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(`${headerB64}.${payloadB64}`).digest()
  );

  const sigBuf = Buffer.from(sigB64, "utf8");
  const expBuf = Buffer.from(expectedSigB64, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!decoded || typeof decoded !== "object") return null;
    if (!decoded.exp || decoded.exp < nowSec) return null;
    if (!decoded.email || !decoded.rol) return null;
    return decoded;
  } catch (_) {
    return null;
  }
}

export function extractBearerToken(req) {
  const authHeader =
    req?.headers?.authorization || req?.headers?.Authorization || "";
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

export function requireAuth(req, res, allowedRoles = []) {
  const token = extractBearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: "Autenticación requerida. Inicie sesión nuevamente." });
    return null;
  }

  let user = null;
  try {
    user = verifyToken(token);
  } catch (err) {
    if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
      sendJson(res, 500, { error: `Error de configuración del servidor (${err.code}).` });
      return null;
    }
    sendJson(res, 500, { error: "Error interno validando el token de sesión." });
    return null;
  }

  if (!user) {
    sendJson(res, 401, { error: "Sesión expirada o token inválido." });
    return null;
  }

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    if (!allowedRoles.includes(user.rol)) {
      sendJson(res, 403, {
        error: `Acceso denegado: el rol "${user.rol}" no tiene permisos para esta operación.`
      });
      return null;
    }
  }

  return user;
}

// ============================================================================
// 4. CONTROL GLOBAL DEL SISTEMA (KILL SWITCH CON CACHÉ EN MEMORIA DE 15 s)
// ============================================================================
export function invalidateSystemControlCache() {
  systemControlCache = { data: null, expiresAt: 0 };
}

export function primeSystemControlCache(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  const normalized = {
    estado: String(cfg.estado || "ONLINE").toUpperCase() === "OFFLINE" ? "OFFLINE" : "ONLINE",
    titulo_bloqueo: String(cfg.titulo_bloqueo || DEFAULT_SYSTEM_CONTROL.titulo_bloqueo),
    mensaje_bloqueo: String(cfg.mensaje_bloqueo ?? DEFAULT_SYSTEM_CONTROL.mensaje_bloqueo),
    codigo_error: String(cfg.codigo_error || DEFAULT_SYSTEM_CONTROL.codigo_error),
    actualizado_en: cfg.actualizado_en || new Date().toISOString()
  };
  systemControlCache = {
    data: normalized,
    expiresAt: Date.now() + SYSTEM_CONTROL_CACHE_TTL_MS
  };
  return normalized;
}

export async function getSystemControl(sql, options = {}) {
  const forceRefresh = Boolean(options && options.forceRefresh);
  const now = Date.now();

  if (!forceRefresh && systemControlCache.data && now < systemControlCache.expiresAt) {
    return systemControlCache.data;
  }

  const rows = await sql`
    SELECT estado, titulo_bloqueo, mensaje_bloqueo, codigo_error, actualizado_en
    FROM sistema_control
    ORDER BY id ASC
    LIMIT 1
  `;

  const row = rows[0] || DEFAULT_SYSTEM_CONTROL;
  return primeSystemControlCache(row);
}

export async function ensureSystemOnline(sql, res) {
  const cfg = await getSystemControl(sql);
  if (cfg.estado !== "ONLINE") {
    sendJson(res, 503, {
      error: cfg.titulo_bloqueo || "Sistema temporalmente fuera de línea.",
      code: cfg.codigo_error || "SYS_DEV_LOCK_503",
      config: cfg
    });
    return false;
  }
  return true;
}

// ============================================================================
// 5. NORMALIZACIÓN DE CÉDULA Y HASH DE EXPEDIENTE
// ============================================================================
export function normalizeCedula(raw) {
  const clean = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/\./g, "");

  if (!clean) return "";

  const prefixed = clean.match(/^([VEJP])[-_]?(\d+)$/);
  if (prefixed) {
    return `${prefixed[1]}-${prefixed[2]}`;
  }

  if (/^\d+$/.test(clean)) {
    return `V-${clean}`;
  }

  return clean.slice(0, 30);
}

export function generateParticipantHash(nombreCompleto = "") {
  const initials = String(nombreCompleto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "CF";

  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `COF-${year}-${rand}-${initials}`;
}
