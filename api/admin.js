/**
 * ============================================================================
 * COFTAH ACREDITADOS - INGESTA MASIVA DE LOTES EXCEL (api/admin.js)
 * Ruta: POST /api/admin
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

function sanitizeIsoDate(val, fallback = null) {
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
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Método no permitido." });
  }

  // 1. Verificar sesión válida (admin o superadmin_dev)
  const user = requireAuth(req, res, ["admin", "superadmin_dev"]);
  if (!user) return;

  try {
    const sql = getSql();

    // 2. Verificar Kill Switch en servidor
    const online = await ensureSystemOnline(sql, res);
    if (!online) return;

    // 3. Validar estructura del lote entrante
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
      const horas = Math.max(1, parseInt(String(r?.horas ?? 24), 10) || 24);
      const fechaEmision = sanitizeIsoDate(r?.fecha_emision_iso, todayISO);
      const fechaVencimiento = sanitizeIsoDate(r?.fecha_vencimiento_iso, "");

      let codigo = String(r?.codigo || "").trim().slice(0, 40);
      if (!codigo || seenCertCodes.has(codigo)) {
        codigo = generateServerCertCode(idx);
      }
      seenCertCodes.add(codigo);

      cleanedRows.push({
        cedula,
        nombre,
        perfil,
        formacion,
        horas,
        fechaEmision,
        fechaVencimiento,
        codigo
      });
    });

    if (cleanedRows.length === 0) {
      return sendJson(res, 400, {
        error: "Ninguna fila contenía cédula y nombre válidos."
      });
    }

    // 4. Consultar qué cédulas ya existen en Neon para preservar su qr_hash único
    const uniqueCedulas = [...new Set(cleanedRows.map((r) => r.cedula))];
    const existingRows = await sql`
      SELECT cedula, qr_hash
      FROM participantes
      WHERE cedula = ANY(${uniqueCedulas}::text[])
    `;

    const existingMap = new Map();
    existingRows.forEach((row) => existingMap.set(row.cedula, row.qr_hash));

    // 5. Consolidar participantes únicos del bloque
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

    // 6. Upsert masivo de participantes (conservando siempre el qr_hash histórico)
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

    // 7. Inserción masiva de certificados / formaciones vinculados por cédula
    const cCodigos = cleanedRows.map((r) => r.codigo);
    const cCedulas = cleanedRows.map((r) => r.cedula);
    const cCursos = cleanedRows.map((r) => r.formacion);
    const cHoras = cleanedRows.map((r) => r.horas);
    const cEmisiones = cleanedRows.map((r) => r.fechaEmision);
    const cVencimientos = cleanedRows.map((r) => r.fechaVencimiento);
    const cPlantillas = cleanedRows.map((r) => r.perfil);

    const insertedCertsRows = await sql`
      INSERT INTO certificados (
        id_certificado,
        cedula,
        nombre_curso,
        horas_academicas,
        fecha_emision,
        fecha_vencimiento,
        plantilla_usada
      )
      SELECT
        u.id_certificado,
        u.cedula,
        u.nombre_curso,
        u.horas_academicas,
        u.fecha_emision::date,
        NULLIF(u.fecha_vencimiento, '')::date,
        u.plantilla_usada
      FROM unnest(
        ${cCodigos}::text[],
        ${cCedulas}::text[],
        ${cCursos}::text[],
        ${cHoras}::int[],
        ${cEmisiones}::text[],
        ${cVencimientos}::text[],
        ${cPlantillas}::text[]
      ) AS u(
        id_certificado,
        cedula,
        nombre_curso,
        horas_academicas,
        fecha_emision,
        fecha_vencimiento,
        plantilla_usada
      )
      ON CONFLICT (id_certificado) DO NOTHING
      RETURNING id_certificado
    `;

    return sendJson(res, 200, {
      ok: true,
      hashByCedula,
      newPeopleCount,
      updatedPeopleCount,
      insertedCerts: insertedCertsRows.length
    });
  } catch (err) {
    console.error("[API ADMIN] Error procesando lote:", err);
    return sendJson(res, 500, {
      error: "Error guardando el lote en Neon PostgreSQL. Verifique el esquema SQL y reintente."
    });
  }
}