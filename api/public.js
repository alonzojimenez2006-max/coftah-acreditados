/**
 * ============================================================================
 * COFTAH ACREDITADOS - CONSULTAS PÚBLICAS (api/public.js)
 * Rutas:
 *   - GET /api/public?mode=search&q=&perfil=&estado=&page=1&limit=20
 *   - GET /api/public?mode=expediente&exp=HASH  (o &cedula=V-...)
 * ============================================================================
 */

import { getSql, sendJson, ensureSystemOnline, normalizeCedula } from "./_db.js";

function getQueryParam(req, name) {
  if (req.query && req.query[name] !== undefined) {
    const val = req.query[name];
    return Array.isArray(val) ? String(val[0] || "") : String(val || "");
  }
  try {
    const url = new URL(req.url, "http://localhost");
    return url.searchParams.get(name) || "";
  } catch (_) {
    return "";
  }
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  try {
    const sql = getSql();

    // Verificar Kill Switch en servidor antes de devolver cualquier dato
    const online = await ensureSystemOnline(sql, res);
    if (!online) return;

    const mode = getQueryParam(req, "mode").trim().toLowerCase();

    // ========================================================================
    // MODO 1: VERIFICACIÓN DE EXPEDIENTE POR CÓDIGO QR (expediente.html)
    // ========================================================================
    if (mode === "expediente") {
      const expHash = getQueryParam(req, "exp").trim();
      const cedulaRaw = getQueryParam(req, "cedula").trim();

      if (!expHash && !cedulaRaw) {
        return sendJson(res, 400, {
          found: false,
          error: "Debe proporcionar un código de expediente (exp) o una cédula."
        });
      }

      let people = [];
      if (expHash) {
        people = await sql`
          SELECT cedula, nombre_completo, perfil, qr_hash
          FROM participantes
          WHERE qr_hash = ${expHash}
          LIMIT 1
        `;
      } else {
        const normalized = normalizeCedula(cedulaRaw);
        people = await sql`
          SELECT cedula, nombre_completo, perfil, qr_hash
          FROM participantes
          WHERE cedula = ${normalized}
          LIMIT 1
        `;
      }

      const person = people[0];
      if (!person) {
        return sendJson(res, 404, {
          found: false,
          error: "Expediente no encontrado."
        });
      }

      const certificados = await sql`
        SELECT
          id_certificado,
          nombre_curso,
          horas_academicas,
          TO_CHAR(fecha_emision, 'YYYY-MM-DD') AS fecha_emision,
          TO_CHAR(fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento,
          plantilla_usada
        FROM certificados
        WHERE cedula = ${person.cedula}
        ORDER BY fecha_emision DESC, id_certificado DESC
      `;

      return sendJson(res, 200, {
        found: true,
        participant: {
          ...person,
          certificados
        }
      });
    }

    // ========================================================================
    // MODO 2: BUSCADOR CORPORATIVO PAGINADO (index.html)
    // ========================================================================
    if (mode === "search") {
      const rawQ = getQueryParam(req, "q").trim();
      const perfilRaw = getQueryParam(req, "perfil").trim() || "ALL";
      const estadoRaw = getQueryParam(req, "estado").trim().toUpperCase() || "ALL";
      const page = Math.max(1, parseInt(getQueryParam(req, "page") || "1", 10) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(getQueryParam(req, "limit") || "20", 10) || 20));
      const offset = (page - 1) * limit;

      // Protección anti-extracción masiva
      if (rawQ.length < 2 && perfilRaw === "ALL" && estadoRaw === "ALL") {
        return sendJson(res, 200, { participants: [], total: 0, page, limit });
      }

      const qPattern = rawQ.length >= 2 ? `%${rawQ}%` : null;
      const numericOnly = rawQ.replace(/[^0-9]/g, "");
      const qNumPattern = numericOnly.length >= 4 && numericOnly !== rawQ ? `%${numericOnly}%` : null;
      const perfilParam = perfilRaw !== "ALL" ? perfilRaw : null;
      const allowedStates = ["ALL", "VIGENTE", "POR_VENCER", "VENCIDO"];
      const estadoParam = allowedStates.includes(estadoRaw) ? estadoRaw : "ALL";

      const countRows = await sql`
        SELECT COUNT(*)::int AS total
        FROM participantes p
        WHERE
          (
            ${qPattern}::text IS NULL
            OR p.cedula ILIKE ${qPattern}
            OR p.nombre_completo ILIKE ${qPattern}
            OR p.qr_hash ILIKE ${qPattern}
            OR (${qNumPattern}::text IS NOT NULL AND p.cedula ILIKE ${qNumPattern})
          )
          AND (${perfilParam}::text IS NULL OR p.perfil = ${perfilParam})
          AND (
            ${estadoParam}::text = 'ALL'
            OR (
              ${estadoParam}::text = 'VENCIDO'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND c.fecha_vencimiento < CURRENT_DATE
              )
            )
            OR (
              ${estadoParam}::text = 'POR_VENCER'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND c.fecha_vencimiento >= CURRENT_DATE
                  AND c.fecha_vencimiento <= CURRENT_DATE + INTERVAL '30 days'
              )
            )
            OR (
              ${estadoParam}::text = 'VIGENTE'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND (c.fecha_vencimiento > CURRENT_DATE + INTERVAL '30 days' OR c.fecha_vencimiento IS NULL)
              )
            )
          )
      `;

      const total = countRows[0]?.total || 0;
      if (total === 0) {
        return sendJson(res, 200, { participants: [], total: 0, page, limit });
      }

      const participants = await sql`
        SELECT
          p.cedula,
          p.nombre_completo,
          p.perfil,
          p.qr_hash,
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'id_certificado', c.id_certificado,
                  'nombre_curso', c.nombre_curso,
                  'horas_academicas', c.horas_academicas,
                  'fecha_emision', TO_CHAR(c.fecha_emision, 'YYYY-MM-DD'),
                  'fecha_vencimiento', TO_CHAR(c.fecha_vencimiento, 'YYYY-MM-DD')
                )
                ORDER BY c.fecha_emision DESC, c.id_certificado DESC
              )
              FROM certificados c
              WHERE c.cedula = p.cedula
            ),
            '[]'::json
          ) AS certificados
        FROM participantes p
        WHERE
          (
            ${qPattern}::text IS NULL
            OR p.cedula ILIKE ${qPattern}
            OR p.nombre_completo ILIKE ${qPattern}
            OR p.qr_hash ILIKE ${qPattern}
            OR (${qNumPattern}::text IS NOT NULL AND p.cedula ILIKE ${qNumPattern})
          )
          AND (${perfilParam}::text IS NULL OR p.perfil = ${perfilParam})
          AND (
            ${estadoParam}::text = 'ALL'
            OR (
              ${estadoParam}::text = 'VENCIDO'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND c.fecha_vencimiento < CURRENT_DATE
              )
            )
            OR (
              ${estadoParam}::text = 'POR_VENCER'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND c.fecha_vencimiento >= CURRENT_DATE
                  AND c.fecha_vencimiento <= CURRENT_DATE + INTERVAL '30 days'
              )
            )
            OR (
              ${estadoParam}::text = 'VIGENTE'
              AND EXISTS (
                SELECT 1 FROM certificados c
                WHERE c.cedula = p.cedula
                  AND (c.fecha_vencimiento > CURRENT_DATE + INTERVAL '30 days' OR c.fecha_vencimiento IS NULL)
              )
            )
          )
        ORDER BY p.ultima_actualizacion DESC, p.nombre_completo ASC
        LIMIT ${limit}
        OFFSET ${offset}
      `;

      return sendJson(res, 200, {
        participants,
        total,
        page,
        limit
      });
    }

    return sendJson(res, 400, { error: "Parámetro 'mode' inválido. Use 'search' o 'expediente'." });
  } catch (err) {
    console.error("[API PUBLIC] Error:", err);
    return sendJson(res, 500, {
      error: "Error consultando la base de datos en Neon."
    });
  }
}