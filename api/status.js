/**
 * ============================================================================
 * COFTAH ACREDITADOS - ESTADO GLOBAL DEL SISTEMA (api/status.js)
 * Ruta: GET /api/status
 * ============================================================================
 */

import { getSql, getSystemControl, sendJson } from "./_db.js";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  try {
    const sql = getSql();
    const config = await getSystemControl(sql);
    return sendJson(res, 200, config);
  } catch (err) {
    console.error("[API STATUS] Error:", err);
    return sendJson(res, 500, {
      error: "No se pudo consultar el estado del sistema."
    });
  }
}