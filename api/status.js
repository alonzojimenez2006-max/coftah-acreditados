/**
 * ============================================================================
 * COFTAH ACREDITADOS - ESTADO GLOBAL DEL SISTEMA (api/status.js)
 * Ruta: GET /api/status  (acepta ?fresh=1 para omitir caché de 15 s)
 * ============================================================================
 */

import crypto from "crypto";
import { getSql, sendJson, getSystemControl } from "./_db.js";

function isFreshRequested(req) {
  if (req?.query?.fresh === "1" || req?.query?.fresh === "true") return true;
  try {
    const url = new URL(req.url, "http://localhost");
    const v = url.searchParams.get("fresh");
    return v === "1" || v === "true";
  } catch (_) {
    return false;
  }
}

export default async function handler(req, res) {
  const requestId = crypto.randomBytes(4).toString("hex").toUpperCase();

  if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  try {
    res.setHeader("Cache-Control", "no-store");
  } catch (_) {}

  try {
    const sql = getSql();
    const cfg = await getSystemControl(sql, { forceRefresh: isFreshRequested(req) });
    const online = cfg.estado === "ONLINE";

    return sendJson(res, 200, {
      ok: true,
      online,
      ...cfg,
      config: cfg
    });
  } catch (err) {
    console.error(`[API STATUS][Ref:${requestId}]`, err);
    if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
      return sendJson(res, 500, {
        ok: false,
        error: `Configuración de entorno incompleta (${err.code}). Ref: ${requestId}`
      });
    }
    return sendJson(res, 500, {
      ok: false,
      error: `Error consultando el estado del sistema en Neon. Ref: ${requestId}`
    });
  }
}
