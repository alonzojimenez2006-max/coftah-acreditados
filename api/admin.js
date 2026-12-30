/**
 * ============================================================================
 * COFTAH ACREDITADOS - INGESTA MASIVA DE LOTES EXCEL (api/admin.js)
 * Ruta: POST /api/admin
 * Soporta 16 columnas: datos base + código certificado, código credencial,
 * ubicación, fecha inicio, fecha culminación, código curso, libro, folio y facilitador.
 * Roles permitidos: admin, superadmin_dev
 * ============================================================================
 */

import crypto from "crypto";
import {
  getSql,
  sendJson,
  parseJsonBody,
  requireAuth,
  ensureSystemOnline,
  normalizeCedula,
  generateParticipantHash
} from "./_db.js";

const MAX_CHUNK_SIZE = 250;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeIsoDate(val, fallback = "") {
  if (!val) return fallback;
  const s = String(val).trim().slice(0, 10);
  return ISO_DATE_RE.test(s) ? s : fallback;
}

function generateServerCertCode(idx) {
  const year = new Date().getFullYear();
  const rnd = crypto.randomBytes(3).toString("hex").toUpperCase();
  const seq = String((idx + 1) % 1000).padStart(3, "0");
  return `CERT-${year}-${rnd}${seq}`;
}

export default async function handler(req, res) {
  const requestId = crypto.randomBytes(4).toString("hex").toUpperCase();

  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  const user = requireAuth(req, res, ["admin", "superadmin_dev"]);
  if (!user) return;

  try {
    const sql = getSql();
    const online = await ensureSystemOnline(sql, res);
    if (!online) return;

    const body = parseJsonBody(req);
    const inputRows = Array.isArray(body.rows) ? body.rows : [];

    if (inputRows.length === 0) {
      return sendJson(res, 400, { error: "No se recibieron filas válidas para guardar." });
    }

    if (inputRows.length > MAX_CHUNK_SIZE) {
      return sendJson(res, 400, {
        error: `El bloque excede el máximo permitido de ${MAX_CHUNK_SIZE} filas por petición.`
      });
    }

    const todayISO = new Date().toISOString().slice(0, 10);
    const cleanedRows = [];
    const seenCertCodes = new Set();

    inputRows.forEach((r, idx) => {
      const cedula = normalizeCedula(r?.cedula);
      const nombre = String(r?.nombre || "").trim().slice(0, 150);
      if (!cedula || !nombre) return;

      const perfil = (String(r?.perfil || "Operador").trim() || "Operador").slice(0, 50);
      const formacion = (
        String(r?.formacion || "Formación Integral COFTAH").trim() || "Formación Integral COFTAH"
      ).slice(0, 200);
      const horas = Math.max(1, parseInt(String(r?.horas ?? 8), 10) || 8);

      const fechaEmision = sanitizeIsoDate(r?.fecha_emision_iso || r?.fecha_emision, todayISO);
      const fechaVencimiento = sanitizeIsoDate(r?.fecha_vencimiento_iso || r?.fecha_vencimiento, "");
      const fechaInicio = sanitizeIsoDate(r?.fecha_inicio_iso || r?.fecha_inicio, fechaEmision);
      const fechaCulminacion = sanitizeIsoDate(
        r?.fecha_culminacion_iso || r?.fecha_culminacion,
        fechaEmision
      );

      let codigo = String(r?.codigo || r?.id_certificado || "").trim().slice(0, 40);
      if (!codigo || seenCertCodes.has(codigo)) {
        codigo = generateServerCertCode(idx);
      }
      seenCertCodes.add(codigo);

      const codigoCredencial = String(r?.codigo_credencial || "").trim().slice(0, 40);
      const ubicacion = String(r?.ubicacion || "").trim().slice(0, 150);
      const codigoCurso = String(r?.codigo_curso || "").trim().slice(0, 40);
      const numeroLibro = String(r?.numero_libro || "").trim().slice(0, 30);
      const numeroFolio = String(r?.numero_folio || "").trim().slice(0, 30);
      const facilitador = String(r?.facilitador || "").trim().slice(0, 150);

      cleanedRows.push({
        cedula,
        nombre,
        perfil,
        formacion,
        horas,
        fechaEmision,
        fechaVencimiento,
        fechaInicio,
        fechaCulminacion,
        codigo,
        codigoCredencial,
        ubicacion,
        codigoCurso,
        numeroLibro,
        numeroFolio,
        facilitador
      });
    });

    if (cleanedRows.length === 0) {
      return sendJson(res, 400, {
        error: "Ninguna fila contenía cédula y nombre válidos."
      });
    }

    // Preservar el qr_hash único de las cédulas ya existentes en Neon
    const uniqueCedulas = [...new Set(cleanedRows.map((r) => r.cedula))];
    const existingRows = await sql`
      SELECT cedula, qr_hash
      FROM participantes
      WHERE cedula = ANY(${uniqueCedulas}::text[])
    `;

    const existingMap = new Map();
    existingRows.forEach((row) => existingMap.set(row.cedula, row.qr_hash));

    const participantsMap = new Map();
    let newPeopleCount = 0;
    let updatedPeopleCount = 0;

    cleanedRows.forEach((r) => {
      if (!participantsMap.has(r.cedula)) {
        const existingHash = existingMap.get(r.cedula);
        if (existingHash) {
          updatedPeopleCount++;
        } else {
          newPeopleCount++;
        }
        participantsMap.set(r.cedula, {
          cedula: r.cedula,
          nombre: r.nombre,
          perfil: r.perfil,
          qr_hash: existingHash || generateParticipantHash(r.nombre)
        });
      } else {
        const current = participantsMap.get(r.cedula);
        current.nombre = r.nombre || current.nombre;
        current.perfil = r.perfil || current.perfil;
      }
    });

    const participantsList = Array.from(participantsMap.values());
    const pCedulas = participantsList.map((p) => p.cedula);
    const pNombres = participantsList.map((p) => p.nombre);
    const pPerfiles = participantsList.map((p) => p.perfil);
    const pHashes = participantsList.map((p) => p.qr_hash);

    const upsertedParticipants = await sql`
      INSERT INTO participantes (cedula, nombre_completo, perfil, qr_hash, ultima_actualizacion)
      SELECT u.cedula, u.nombre_completo, u.perfil, u.qr_hash, NOW()
      FROM unnest(
        ${pCedulas}::text[],
        ${pNombres}::text[],
        ${pPerfiles}::text[],
        ${pHashes}::text[]
      ) AS u(cedula, nombre_completo, perfil, qr_hash)
      ON CONFLICT (cedula) DO UPDATE SET
        nombre_completo = EXCLUDED.nombre_completo,
        perfil = EXCLUDED.perfil,
        ultima_actualizacion = NOW()
      RETURNING cedula, qr_hash
    `;

    const hashByCedula = {};
    upsertedParticipants.forEach((p) => {
      hashByCedula[p.cedula] = p.qr_hash;
    });

    const cCodigos = cleanedRows.map((r) => r.codigo);
    const cCedulas = cleanedRows.map((r) => r.cedula);
    const cCursos = cleanedRows.map((r) => r.formacion);
    const cHoras = cleanedRows.map((r) => r.horas);
    const cEmisiones = cleanedRows.map((r) => r.fechaEmision);
    const cVencimientos = cleanedRows.map((r) => r.fechaVencimiento);
    const cPlantillas = cleanedRows.map((r) => r.perfil);
    const cCodCred = cleanedRows.map((r) => r.codigoCredencial);
    const cUbicaciones = cleanedRows.map((r) => r.ubicacion);
    const cInicios = cleanedRows.map((r) => r.fechaInicio);
    const cCulminaciones = cleanedRows.map((r) => r.fechaCulminacion);
    const cCodCurso = cleanedRows.map((r) => r.codigoCurso);
    const cLibros = cleanedRows.map((r) => r.numeroLibro);
    const cFolios = cleanedRows.map((r) => r.numeroFolio);
    const cFacilitadores = cleanedRows.map((r) => r.facilitador);

    const insertedCertsRows = await sql`
      INSERT INTO certificados (
        id_certificado,
        cedula,
        nombre_curso,
        horas_academicas,
        fecha_emision,
        fecha_vencimiento,
        plantilla_usada,
        codigo_credencial,
        ubicacion,
        fecha_inicio,
        fecha_culminacion,
        codigo_curso,
        numero_libro,
        numero_folio,
        facilitador
      )
      SELECT
        u.id_certificado,
        u.cedula,
        u.nombre_curso,
        u.horas_academicas,
        u.fecha_emision::date,
        NULLIF(u.fecha_vencimiento, '')::date,
        u.plantilla_usada,
        NULLIF(u.codigo_credencial, ''),
        NULLIF(u.ubicacion, ''),
        NULLIF(u.fecha_inicio, '')::date,
        NULLIF(u.fecha_culminacion, '')::date,
        NULLIF(u.codigo_curso, ''),
        NULLIF(u.numero_libro, ''),
        NULLIF(u.numero_folio, ''),
        NULLIF(u.facilitador, '')
      FROM unnest(
        ${cCodigos}::text[],
        ${cCedulas}::text[],
        ${cCursos}::text[],
        ${cHoras}::int[],
        ${cEmisiones}::text[],
        ${cVencimientos}::text[],
        ${cPlantillas}::text[],
        ${cCodCred}::text[],
        ${cUbicaciones}::text[],
        ${cInicios}::text[],
        ${cCulminaciones}::text[],
        ${cCodCurso}::text[],
        ${cLibros}::text[],
        ${cFolios}::text[],
        ${cFacilitadores}::text[]
      ) AS u(
        id_certificado,
        cedula,
        nombre_curso,
        horas_academicas,
        fecha_emision,
        fecha_vencimiento,
        plantilla_usada,
        codigo_credencial,
        ubicacion,
        fecha_inicio,
        fecha_culminacion,
        codigo_curso,
        numero_libro,
        numero_folio,
        facilitador
      )
      ON CONFLICT (id_certificado) DO UPDATE SET
        nombre_curso = EXCLUDED.nombre_curso,
        horas_academicas = EXCLUDED.horas_academicas,
        fecha_emision = EXCLUDED.fecha_emision,
        fecha_vencimiento = EXCLUDED.fecha_vencimiento,
        plantilla_usada = EXCLUDED.plantilla_usada,
        codigo_credencial = COALESCE(EXCLUDED.codigo_credencial, certificados.codigo_credencial),
        ubicacion = COALESCE(EXCLUDED.ubicacion, certificados.ubicacion),
        fecha_inicio = COALESCE(EXCLUDED.fecha_inicio, certificados.fecha_inicio),
        fecha_culminacion = COALESCE(EXCLUDED.fecha_culminacion, certificados.fecha_culminacion),
        codigo_curso = COALESCE(EXCLUDED.codigo_curso, certificados.codigo_curso),
        numero_libro = COALESCE(EXCLUDED.numero_libro, certificados.numero_libro),
        numero_folio = COALESCE(EXCLUDED.numero_folio, certificados.numero_folio),
        facilitador = COALESCE(EXCLUDED.facilitador, certificados.facilitador)
      RETURNING id_certificado
    `;

    return sendJson(res, 200, {
      ok: true,
      requestId,
      hashByCedula,
      newPeopleCount,
      updatedPeopleCount,
      insertedCerts: insertedCertsRows.length
    });
  } catch (err) {
    console.error(`[API ADMIN][Ref:${requestId}] Error procesando lote:`, err);
    if (err?.code === "ENV_MISSING" || err?.code === "ENV_INVALID") {
      return sendJson(res, 500, {
        error: `Configuración de entorno incompleta (${err.code}). Ref: ${requestId}`
      });
    }
    return sendJson(res, 500, {
      error: `Error guardando el lote en Neon PostgreSQL. Ref: ${requestId}`
    });
  }
}
