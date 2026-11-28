/**
 * ============================================================================
 * COFTAH ACREDITADOS - CONTROL MAESTRO KILL SWITCH (api/control.js)
 * Rutas:
 *   - GET  /api/control -> Consulta configuración actual (solo superadmin_dev)
 *   - POST /api/control -> Actualiza ONLINE/OFFLINE y textos de bloqueo
 * ============================================================================
 */

import {
  getSql,
  sendJson,
  parseJsonBody,
  requireAuth,
  getSystemControl
} from "./_db.js";

export default async function handler(req, res) {
  // Solo el desarrollador root puede operar este endpoint
  const devUser = requireAuth(req, res, ["superadmin_dev"]);
  if (!devUser) return;

  try {
    const sql = getSql();

    if (req.method === "GET") {
      const config = await getSystemControl(sql);
      return sendJson(res, 200, { ok: true, config });
    }

    if (req.method === "POST") {
      const body = parseJsonBody(req);
      const current = await getSystemControl(sql);

      let nextEstado = current.estado || "ONLINE";
      if (body.estado !== undefined && body.estado !== null && String(body.estado).trim() !== "") {
        const normalized = String(body.estado).trim().toUpperCase();
        if (normalized !== "ONLINE" && normalized !== "OFFLINE") {
          return sendJson(res, 400, { error: "El estado debe ser 'ONLINE' o 'OFFLINE'." });
        }
        nextEstado = normalized;
      }

      const nextTitulo = (
        body.titulo_bloqueo !== undefined
          ? String(body.titulo_bloqueo).trim()
          : current.titulo_bloqueo
      ).slice(0, 150) || "Plataforma Temporalmente Suspendida";

      const nextCodigo = (
        body.codigo_error !== undefined
          ? String(body.codigo_error).trim()
          : current.codigo_error
      ).slice(0, 40) || "SYS_DEV_LOCK_503";

      const nextMensaje =
        body.mensaje_bloqueo !== undefined
          ? String(body.mensaje_bloqueo).trim()
          : current.mensaje_bloqueo;

      const updatedRows = await sql`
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
          ${nextEstado},
          ${nextTitulo},
          ${nextMensaje},
          ${nextCodigo},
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

      return sendJson(res, 200, {
        ok: true,
        config: updatedRows[0]
      });
    }

    return sendJson(res, 405, { error: "Método no permitido." });
  } catch (err) {
    console.error("[API CONTROL] Error:", err);
    return sendJson(res, 500, {
      error: "No se pudo actualizar la tabla sistema_control en Neon."
    });
  }
}