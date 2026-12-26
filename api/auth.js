/**
 * ============================================================================
 * COFTAH ACREDITADOS - AUTENTICACIÓN Y VERIFICACIÓN DE SESIÓN (api/auth.js)
 * Rutas:
 *   - POST /api/auth -> Inicia sesión y devuelve token firmado + datos de rol
 *   - GET  /api/auth -> Valida que el token Bearer siga vigente y activo
 * ============================================================================
 */

import crypto from "crypto";
import {
  getSql,
  sendJson,
  parseJsonBody,
  signToken,
  verifyToken,
  getBearerToken,
  ensureSystemOnline
} from "./_db.js";

function makeRequestId() {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

export default async function handler(req, res) {
  const requestId = makeRequestId();

  try {
    const sql = getSql();

    // ------------------------------------------------------------------------
    // GET /api/auth -> Verificar sesión activa (admin.html y control-maestro.html)
    // ------------------------------------------------------------------------
    if (req.method === "GET") {
      const token = getBearerToken(req);
      const decoded = verifyToken(token);
      if (!decoded) {
        return sendJson(res, 401, {
          authenticated: false,
          error: "Sesión expirada o inválida."
        });
      }

      const rows = await sql`
        SELECT id, email, rol, activo
        FROM usuarios
        WHERE id = ${decoded.id}
        LIMIT 1
      `;

      const user = rows[0];
      if (!user || !user.activo) {
        return sendJson(res, 401, {
          authenticated: false,
          error: "Cuenta inactiva o inexistente."
        });
      }

      return sendJson(res, 200, {
        authenticated: true,
        user: {
          id: user.id,
          email: user.email,
          rol: user.rol
        }
      });
    }

    // ------------------------------------------------------------------------
    // POST /api/auth -> Iniciar sesión con correo y contraseña
    // ------------------------------------------------------------------------
    if (req.method === "POST") {
      const body = parseJsonBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");

      if (!email || !password) {
        return sendJson(res, 400, { error: "Ingrese su correo y contraseña." });
      }

      const rows = await sql`
        SELECT id, email, rol, activo
        FROM usuarios
        WHERE LOWER(email) = ${email}
          AND password_hash = crypt(${password}, password_hash)
        LIMIT 1
      `;

      const user = rows[0];
      if (!user || !user.activo) {
        return sendJson(res, 401, {
          error: "Correo o contraseña incorrectos. Verifique e intente de nuevo."
        });
      }

      // Si la plataforma está APAGADA, solo superadmin_dev puede iniciar sesión
      if (user.rol !== "superadmin_dev") {
        const online = await ensureSystemOnline(sql, res);
        if (!online) return;
      }

      const token = signToken(user);

      return sendJson(res, 200, {
        token,
        user: {
          id: user.id,
          email: user.email,
          rol: user.rol
        }
      });
    }

    return sendJson(res, 405, { error: "Método no permitido." });
  } catch (err) {
    const msg = String(err?.message || "Error desconocido");
    const code = err?.code || null;

    console.error(`[API AUTH][${requestId}] Error:`, {
      message: msg,
      code
    });

    // Diagnóstico claro cuando falta o es inválida una variable de entorno en Vercel
    if (msg.startsWith("ENV_MISSING:") || msg.startsWith("ENV_INVALID:")) {
      return sendJson(res, 500, {
        error: `${msg} (Ref: ${requestId})`
      });
    }

    return sendJson(res, 500, {
      error: `Error interno al autenticar. Revise los Registros de Vercel (Ref: ${requestId}).`
    });
  }
}
