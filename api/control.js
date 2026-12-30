/**
 * ============================================================================
 * COFTAH ACREDITADOS - CONTROL MAESTRO / KILL SWITCH (api/control.js)
 * Rutas:
 *   - GET              /api/control -> Lectura directa del estado (solo superadmin_dev)
 *   - POST / PUT / PATCH /api/control -> Prende/apaga plataforma y actualiza textos
 * Seguridad:
 *   - Rechaza 401 si no hay sesión válida.
 *   - Rechaza 403 en servidor si el rol no es exactamente "superadmin_dev".
 * ============================================================================
 */

import crypto from "crypto";
import {
  getSql,
  sendJson,
  parseJsonBody,
  requireAuth,
  getSystemControl,
  primeSystemControlCache
} from "./_db.js";

const ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH"];

export default async function handler(req, res) {
  const requestId = crypto.randomBytes(4).toString("hex").toUpperCase();

  try {
    res.setHeader("Cache-Control", "no-store");
  } catch (_) {}

  if (!ALLOWED_METHODS.includes(req.method)) {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  // Rechazo estricto en servidor: 401 sin token, 403 si el rol es "admin"
  const user = requireAuth(req, res, ["superadmin_dev"]);
  if (!user) return;

  try {
    const sql = getSql();

    if (req.method === "GET") {
      const cfg = await getSystemControl(sql, { forceRefresh: true });
      return sendJson(res, 200, {
        ok: true,
        requestId,
        ...cfg,
        config: cfg
      });
    }

    const body = parseJsonBody(req);
    const rawEstado = String(body.estado || "").trim().toUpperCase();

    if (rawEstado !== "ONLINE" && rawEstado !== "OFFLINE") {
      return sendJson(res, 400, {
        error: "Estado inválido. Debe enviar 'ONLINE' o 'OFFLINE'."
      });
    }

    const tituloBloqueo = (
      String(body.titulo_bloqueo || "Plataforma Temporalmente Suspendida").trim() ||
      "Plataforma Temporalmente Suspendida"
    ).slice(0, 160);

    const codigoError = (
      String(body.codigo_error || "SYS_DEV_LOCK_503").trim() || "SYS_DEV_LOCK_503"
    ).slice(0, 60);

    const mensajeBloqueo = String(body.mensaje_bloqueo || "").trim().slice(0, 600);

    const rows = await sql`
      INSERT INTO sistema_control (
        id,
        estado,
        titulo_bloqueo,
        mensaje_bloqueo,
        codigo_error,
        actualizado_en
      )
      VALUES (
        1,
        ${rawEstado},
        ${tituloBloqueo},
        ${mensajeBloqueo},
        ${codigoError},
        NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        estado = EXCLUDED.estado,
        titulo_bloqueo = EXCLUDED.titulo_bloqueo,
        mensaje_bloqueo = EXCLUDED.mensaje_bloqueo,
        codigo_error = EXCLUDED.codigo_error,
        actualizado_en = NOW()
      RETURNING estado, titulo_bloqueo, mensaje_bloqueo, codigo_error, actualizado_en
    `;

    const updated = primeSystemControlCache(
      rows[0] || {
        estado: rawEstado,
        titulo_bloqueo: tituloBloqueo,
        mensaje_bloqueo: mensajeBloqueo,
        codigo_error: codigoError,
        actualizado_en: new Date().toISOString()
      }
    );

    return sendJson(res, 200, {
      ok: true,
      requestId,
      updatedBy: user.email,
      ...updated,
      config: updated
    });
  } catch (err) {
    console.error(`[API CONTROL][Ref:${requestId}]`, err);
    if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
      return sendJson(res, 500, {
        error: `Error de configuración en Vercel (${err.code}). Ref: ${requestId}`
      });
    }
    return sendJson(res, 500, {
      error: `Error actualizando sistema_control en Neon. Ref: ${requestId}`
    });
  }
}
