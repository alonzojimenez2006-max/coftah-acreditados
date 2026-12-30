/**
 * ============================================================================
 * COFTAH ACREDITADOS - AUTENTICACIÓN Y SESIÓN (api/auth.js)
 * Rutas:
 *   - GET  /api/auth -> Valida token activo y retorna perfil de sesión.
 *   - POST /api/auth -> Login con pgcrypto (bcrypt), rate limiting anti fuerza
 *                       bruta (429) y bloqueo 503 si OFFLINE (salvo superadmin_dev).
 * ============================================================================
 */

import crypto from "crypto";
import {
  getSql,
  sendJson,
  parseJsonBody,
  signToken,
  verifyToken,
  extractBearerToken,
  getSystemControl,
  getClientIp
} from "./_db.js";

// Rate limiting en memoria (instancia serverless activa)
const WINDOW_MS = 15 * 60 * 1000; // 15 minutos
const MAX_ATTEMPTS_PER_ACCOUNT = 5;
const MAX_ATTEMPTS_PER_IP = 15;
const rateLimitStore = new Map();

function pruneRateLimitStore(now) {
  if (rateLimitStore.size < 300) return;
  for (const [key, entry] of rateLimitStore.entries()) {
    if (!entry || now >= entry.resetAt) {
      rateLimitStore.delete(key);
    }
  }
}

function getRateLimitStatus(key, limit, now) {
  const entry = rateLimitStore.get(key);
  if (!entry || now >= entry.resetAt) {
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= limit) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function recordFailedAttempt(key, now) {
  const entry = rateLimitStore.get(key);
  if (!entry || now >= entry.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearRateLimitKey(key) {
  rateLimitStore.delete(key);
}

export default async function handler(req, res) {
  const requestId = crypto.randomBytes(4).toString("hex").toUpperCase();

  try {
    res.setHeader("Cache-Control", "no-store");
  } catch (_) {}

  // ==========================================================================
  // GET /api/auth -> VERIFICAR SESIÓN ACTIVA
  // ==========================================================================
  if (req.method === "GET") {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        return sendJson(res, 401, {
          authenticated: false,
          error: "No se recibió token de sesión."
        });
      }

      const user = verifyToken(token);
      if (!user) {
        return sendJson(res, 401, {
          authenticated: false,
          error: "Sesión expirada o token inválido."
        });
      }

      return sendJson(res, 200, {
        authenticated: true,
        user: {
          email: user.email,
          rol: user.rol
        }
      });
    } catch (err) {
      console.error(`[API AUTH GET][Ref:${requestId}]`, err);
      if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
        return sendJson(res, 500, {
          authenticated: false,
          error: `Error de configuración en Vercel (${err.code}). Ref: ${requestId}`
        });
      }
      return sendJson(res, 500, {
        authenticated: false,
        error: `Error interno al validar la sesión. Ref: ${requestId}`
      });
    }
  }

  // ==========================================================================
  // POST /api/auth -> INICIO DE SESIÓN CON RATE LIMITING
  // ==========================================================================
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  try {
    const body = parseJsonBody(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (!email || !password) {
      return sendJson(res, 400, { error: "Debe ingresar correo y contraseña." });
    }

    const now = Date.now();
    pruneRateLimitStore(now);

    const ip = getClientIp(req);
    const ipKey = `ip:${ip}`;
    const acctKey = `acct:${ip}:${email}`;

    const ipCheck = getRateLimitStatus(ipKey, MAX_ATTEMPTS_PER_IP, now);
    const acctCheck = getRateLimitStatus(acctKey, MAX_ATTEMPTS_PER_ACCOUNT, now);

    if (ipCheck.blocked || acctCheck.blocked) {
      const retryAfter = Math.max(ipCheck.retryAfterSec, acctCheck.retryAfterSec);
      const mins = Math.max(1, Math.ceil(retryAfter / 60));
      try {
        res.setHeader("Retry-After", String(retryAfter));
      } catch (_) {}
      return sendJson(res, 429, {
        error: `Demasiados intentos fallidos. Intente nuevamente en ${mins} minuto(s).`,
        retryAfterSec: retryAfter
      });
    }

    const sql = getSql();

    // Validación de contraseña en PostgreSQL mediante pgcrypto (bcrypt)
    const rows = await sql`
      SELECT
        email,
        rol,
        (password_hash = crypt(${password}, password_hash)) AS password_ok
      FROM usuarios
      WHERE LOWER(email) = ${email}
      LIMIT 1
    `;

    const userRow = rows[0];
    if (!userRow || userRow.password_ok !== true) {
      recordFailedAttempt(ipKey, now);
      recordFailedAttempt(acctKey, now);
      return sendJson(res, 401, { error: "Correo o contraseña incorrectos." });
    }

    // Si la plataforma está OFFLINE, solo superadmin_dev puede iniciar sesión
    if (userRow.rol !== "superadmin_dev") {
      const sysCfg = await getSystemControl(sql);
      if (sysCfg.estado !== "ONLINE") {
        return sendJson(res, 503, {
          error:
            sysCfg.titulo_bloqueo ||
            "La plataforma se encuentra temporalmente suspendida.",
          code: sysCfg.codigo_error || "SYS_DEV_LOCK_503",
          config: sysCfg
        });
      }
    }

    // Inicio exitoso: limpia el contador de fallos de esta cuenta/IP
    clearRateLimitKey(acctKey);

    const token = signToken({
      email: userRow.email,
      rol: userRow.rol
    });

    return sendJson(res, 200, {
      ok: true,
      token,
      user: {
        email: userRow.email,
        rol: userRow.rol
      }
    });
  } catch (err) {
    console.error(`[API AUTH POST][Ref:${requestId}]`, err);
    if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
      return sendJson(res, 500, {
        error: `Error de configuración en Vercel (${err.code}). Ref: ${requestId}`
      });
    }
    return sendJson(res, 500, {
      error: `Error interno al autenticar. Verifique Neon y AUTH_SECRET. Ref: ${requestId}`
    });
  }
}
