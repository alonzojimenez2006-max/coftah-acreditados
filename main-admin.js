/**
 * ============================================================================
 * COFTAH ACREDITADOS - LÓGICA DEL PANEL ADMINISTRADOR (main-admin.js)
 * Soporta: 10 columnas de Excel (incluye Código Certificado, Código Credencial
 *          y Ubicación), carga masiva por bloques a /api/admin, vista previa
 *          horizontal en vivo y exportación PDF consolidado / ZIP.
 * Requiere: coftah-core.js, motor-plantillas.js, XLSX (opcional para .xlsx)
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const CHUNK_SIZE = 200;
  let parsedRows = [];
  let savedRows = [];
  let activePreviewIndex = 0;

  // ==========================================================================
  // 1. UTILIDADES DE INTERFAZ
  // ==========================================================================
  function $(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function showBanner(type, message) {
    const box = $("admin-feedback-box") || $("upload-status-box") || $("batch-status-msg");
    if (!box) {
      if (type === "error") console.error("[COFTAH ADMIN]", message);
      return;
    }
    box.classList.remove("hidden", "bg-emerald-50", "text-emerald-800", "border-emerald-300", "bg-red-50", "text-red-800", "border-red-300", "bg-amber-50", "text-amber-900", "border-amber-300");
    if (type === "success") {
      box.classList.add("bg-emerald-50", "text-emerald-800", "border-emerald-300");
    } else if (type === "error") {
      box.classList.add("bg-red-50", "text-red-800", "border-red-300");
    } else {
      box.classList.add("bg-amber-50", "text-amber-900", "border-amber-300");
    }
    box.textContent = message;
  }

  function updateProgress(percent, label) {
    const bar = $("upload-progress-bar") || $("progress-bar");
    const text = $("upload-progress-text") || $("progress-text");
    const wrap = $("upload-progress-wrapper") || $("progress-container");
    if (wrap) wrap.classList.remove("hidden");
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (bar) bar.style.width = `${clamped}%`;
    if (text) text.textContent = label || `${clamped}%`;
  }

  // ==========================================================================
  // 2. PARSEO DE EXCEL (10 COLUMNAS: TAB, COMA, PUNTO Y COMA O .XLSX)
  // ==========================================================================
  function splitLineSmart(line) {
    if (line.includes("\t")) return line.split("\t");
    if (line.includes(";")) return line.split(";");
    return line.split(",");
  }

  function isHeaderRow(cols) {
    const first = String(cols[0] || "").trim().toLowerCase();
    const second = String(cols[1] || "").trim().toLowerCase();
    return (
      first.includes("cedula") ||
      first.includes("cédula") ||
      first === "ci" ||
      second.includes("nombre")
    );
  }

  function mapRawColumnsToRow(cols, idx) {
    const get = (i) => String(cols[i] !== undefined && cols[i] !== null ? cols[i] : "").trim();

    const cedulaRaw = get(0);
    const nombre = get(1);
    if (!cedulaRaw || !nombre) return null;

    const cedula = CoftahCore.normalizeCedula(cedulaRaw);
    const perfil = get(2) || "Operador";
    const formacion = get(3) || "Formación Integral COFTAH";
    const horas = Math.max(1, parseInt(get(4) || "8", 10) || 8);

    const emisionRaw = get(5);
    const vencimientoRaw = get(6);
    const fechaEmisionISO = CoftahCore.toISODate(emisionRaw) || new Date().toISOString().slice(0, 10);
    const fechaVencimientoISO = CoftahCore.toISODate(vencimientoRaw) || "";

    const codigo = get(7) || CoftahCore.generateCertificateCode(idx);
    const codigoCredencial = get(8) || "";
    const ubicacion = get(9) || "";

    return {
      cedula,
      nombre,
      perfil,
      formacion,
      horas,
      emision: CoftahCore.formatDateDMY(fechaEmisionISO),
      vencimiento: fechaVencimientoISO ? CoftahCore.formatDateDMY(fechaVencimientoISO) : "Permanente",
      fecha_emision_iso: fechaEmisionISO,
      fecha_vencimiento_iso: fechaVencimientoISO,
      codigo,
      codigo_credencial: codigoCredencial,
      ubicacion,
      hash: `COF-PREVIEW-${idx + 1}`
    };
  }

  function parseTextareaBatch(rawText) {
    const lines = String(rawText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const rows = [];
    lines.forEach((line, i) => {
      const cols = splitLineSmart(line);
      if (i === 0 && isHeaderRow(cols)) return;
      const mapped = mapRawColumnsToRow(cols, rows.length);
      if (mapped) rows.push(mapped);
    });
    return rows;
  }

  async function parseExcelFile(file) {
    if (!window.XLSX) {
      throw new Error("La librería XLSX no está cargada. Pegue las celdas directamente en el cuadro de texto.");
    }
    const buffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(buffer, { type: "array", cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[firstSheetName];
    const matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });

    const rows = [];
    matrix.forEach((cols, i) => {
      if (!Array.isArray(cols) || cols.every((c) => String(c || "").trim() === "")) return;
      if (i === 0 && isHeaderRow(cols)) return;
      const mapped = mapRawColumnsToRow(cols, rows.length);
      if (mapped) rows.push(mapped);
    });
    return rows;
  }

  // ==========================================================================
  // 3. VISTA PREVIA EN VIVO Y DATOS DE PRUEBA (10 COLUMNAS)
  // ==========================================================================
  function getSamplePreviewRow() {
    const source = savedRows.length > 0 ? savedRows : parsedRows;
    if (source.length > 0) {
      return source[Math.min(activePreviewIndex, source.length - 1)];
    }
    return {
      cedula: "V-16251498",
      nombre: "Robert Martínez",
      perfil: "Operador",
      formacion: "CERTIFICACION INTERNACIONAL EN CONTROL DE ENERGIAS PELIGROSAS (ANSI/ASSP Z244.1-20) (LOCK OUT TAG OUT)",
      horas: 8,
      emision: "17/11/2026",
      vencimiento: "17/11/2027",
      fecha_emision_iso: "2026-11-17",
      fecha_vencimiento_iso: "2027-11-17",
      codigo: "CERT-2026-00145",
      codigo_credencial: "CRED-2026-00145",
      ubicacion: "Anaco, edo. Anzoátegui - Venezuela",
      hash: "COF-DEMO2026-RM"
    };
  }

  function refreshLivePreview() {
    if (window.CoftahTemplates && typeof CoftahTemplates.drawLivePreviews === "function") {
      CoftahTemplates.drawLivePreviews(getSamplePreviewRow());
    }
  }

  function loadTestBatch() {
    const textarea = $("excel-paste-input") || $("batch-input");
    const sample = [
      "CEDULA\tNOMBRE\tPERFIL\tFORMACION\tHORAS\tEMISION\tVENCIMIENTO\tCOD_CERTIFICADO\tCOD_CREDENCIAL\tUBICACION",
      "V-16251498\tRobert Martínez\tOperador\tControl de Energías Peligrosas (LOTO)\t8\t17/11/2026\t17/11/2027\tCERT-2026-00145\tCRED-2026-00145\tAnaco, edo. Anzoátegui - Venezuela",
      "V-18452910\tCarlos Eduardo Méndez\tOperador\tSeguridad en Espacios Confinados\t16\t20/11/2026\t20/11/2027\tCERT-2026-00146\tCRED-2026-00146\tMaturín, edo. Monagas - Venezuela",
      "V-20112233\tMaría Fernanda Gómez\tSupervisor\tSupervisor de Seguridad Industrial H2S\t24\t22/11/2026\t22/11/2027\tCERT-2026-00147\tCRED-2026-00147\tMaturín, edo. Monagas - Venezuela",
      "V-15998877\tJosé Gregorio Rivas\tEspecialista H2S\tManejo Defensivo y Seguridad Vial\t12\t25/11/2026\t25/11/2027\tCERT-2026-00148\tCRED-2026-00148\tEl Tigre, edo. Anzoátegui - Venezuela"
    ].join("\n");

    if (textarea) {
      textarea.value = sample;
    }
    parsedRows = parseTextareaBatch(sample);
    activePreviewIndex = 0;
    refreshLivePreview();
    setText("batch-count-label", `${parsedRows.length} filas listas`);
    showBanner("info", `Lote de prueba cargado (${parsedRows.length} registros con 10 columnas). Pulse procesar para guardar en Neon.`);
  }

  // ==========================================================================
  // 4. ENVÍO POR BLOQUES A POST /api/admin (NEON POSTGRESQL)
  // ==========================================================================
  async function processAndSaveBatch() {
    const textarea = $("excel-paste-input") || $("batch-input");
    if (textarea && textarea.value.trim()) {
      parsedRows = parseTextareaBatch(textarea.value);
    }

    if (parsedRows.length === 0) {
      showBanner("error", "No hay filas válidas para procesar. Pegue su tabla de Excel (10 columnas) o cargue un archivo.");
      return;
    }

    if (parsedRows.length > 150) {
      showBanner("info", `Lote grande detectado (${parsedRows.length} registros). Se guardará en Neon por bloques; para descargar PDF/ZIP se recomienda trabajar en tandas de hasta 150.`);
    }

    const btnProcess = $("btn-process-batch");
    if (btnProcess) btnProcess.disabled = true;

    let totalNew = 0;
    let totalUpdated = 0;
    let totalCerts = 0;
    const mergedHashMap = {};

    try {
      const totalChunks = Math.ceil(parsedRows.length / CHUNK_SIZE);
      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE;
        const chunk = parsedRows.slice(start, start + CHUNK_SIZE);
        const pct = (start / parsedRows.length) * 100;
        updateProgress(pct, `Guardando bloque ${i + 1} de ${totalChunks} en Neon...`);

        const payload = {
          rows: chunk.map((r) => ({
            cedula: r.cedula,
            nombre: r.nombre,
            perfil: r.perfil,
            formacion: r.formacion,
            horas: r.horas,
            fecha_emision_iso: r.fecha_emision_iso,
            fecha_vencimiento_iso: r.fecha_vencimiento_iso,
            codigo: r.codigo,
            codigo_credencial: r.codigo_credencial,
            ubicacion: r.ubicacion
          }))
        };

        const res = await CoftahCore.apiFetch("/api/admin", {
          method: "POST",
          body: JSON.stringify(payload)
        });

        totalNew += res.newPeopleCount || 0;
        totalUpdated += res.updatedPeopleCount || 0;
        totalCerts += res.insertedCerts || 0;
        if (res.hashByCedula) {
          Object.assign(mergedHashMap, res.hashByCedula);
        }
      }

      savedRows = parsedRows.map((r) => ({
        ...r,
        hash: mergedHashMap[r.cedula] || r.hash
      }));

      updateProgress(100, "100% — Lote sincronizado en Neon");
      activePreviewIndex = 0;
      refreshLivePreview();
      showBanner(
        "success",
        `Guardado exitoso: ${totalNew} participantes nuevos, ${totalUpdated} expedientes actualizados, ${totalCerts} certificados registrados.`
      );
    } catch (err) {
      showBanner("error", err.message || "Error al guardar el lote en el servidor.");
      updateProgress(0, "Error al procesar el lote");
    } finally {
      if (btnProcess) btnProcess.disabled = false;
    }
  }

  // ==========================================================================
  // 5. EXPORTACIONES (PDF HORIZONTAL CONSOLIDADO Y ZIP DE CREDENCIALES)
  // ==========================================================================
  async function handleExportPDF() {
    const rows = savedRows.length > 0 ? savedRows : parsedRows;
    if (rows.length === 0) {
      showBanner("error", "Primero cargue y procese un lote para poder exportar el PDF.");
      return;
    }
    try {
      updateProgress(0, "Generando PDF horizontal consolidado...");
      await CoftahTemplates.exportConsolidatedCertificatesPDF(rows, (done, total) => {
        updateProgress((done / total) * 100, `Exportando certificado ${done} de ${total}...`);
      });
      showBanner("success", `PDF consolidado generado con ${rows.length} certificado(s).`);
    } catch (err) {
      showBanner("error", "Error generando el PDF consolidado: " + (err.message || err));
    }
  }

  async function handleExportZIP() {
    const rows = savedRows.length > 0 ? savedRows : parsedRows;
    if (rows.length === 0) {
      showBanner("error", "Primero cargue y procese un lote para poder exportar el ZIP.");
      return;
    }
    try {
      updateProgress(0, "Generando credenciales individuales (.ZIP)...");
      await CoftahTemplates.exportIndividualCredentialsZIP(rows, (done, total) => {
        updateProgress((done / total) * 100, `Empaquetando credencial ${done} de ${total}...`);
      });
      showBanner("success", `Archivo .ZIP generado con ${rows.length} credencial(es) individual(es).`);
    } catch (err) {
      showBanner("error", "Error generando el archivo .ZIP: " + (err.message || err));
    }
  }

  // ==========================================================================
  // 6. EDITOR DE FONDOS PERSONALIZADOS
  // ==========================================================================
  function bindBackgroundEditor() {
    const roleSelect = $("bg-editor-role");
    const certInput = $("bg-upload-cert");
    const credInput = $("bg-upload-cred");
    const certClear = $("bg-clear-cert");
    const credClear = $("bg-clear-cred");
    const overlayToggle = $("bg-clean-overlay-toggle");

    const getRole = () => (roleSelect ? roleSelect.value : "Operador");

    function readAndApply(fileInput, docType) {
      if (!fileInput || !fileInput.files || !fileInput.files[0]) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        await CoftahTemplates.setCustomBackground(getRole(), docType, ev.target.result);
        refreshLivePreview();
        showBanner("success", `Fondo actualizado para ${getRole()} (${docType === "cert" ? "Certificado" : "Credencial"}).`);
      };
      reader.readAsDataURL(fileInput.files[0]);
    }

    if (roleSelect) roleSelect.addEventListener("change", refreshLivePreview);
    if (certInput) certInput.addEventListener("change", () => readAndApply(certInput, "cert"));
    if (credInput) credInput.addEventListener("change", () => readAndApply(credInput, "cred"));
    if (certClear) {
      certClear.addEventListener("click", () => {
        CoftahTemplates.clearCustomBackground(getRole(), "cert");
        refreshLivePreview();
      });
    }
    if (credClear) {
      credClear.addEventListener("click", () => {
        CoftahTemplates.clearCustomBackground(getRole(), "cred");
        refreshLivePreview();
      });
    }
    if (overlayToggle) {
      overlayToggle.checked = CoftahTemplates.getCleanOverlayMode();
      overlayToggle.addEventListener("change", () => {
        CoftahTemplates.setCleanOverlayMode(overlayToggle.checked);
        refreshLivePreview();
      });
    }
  }

  // ==========================================================================
  // 7. INICIALIZACIÓN Y BARRERA DE SESIÓN (SOLO EN admin.html)
  // ==========================================================================
  async function initAdminPage() {
    // Evita que este script provoque un bucle de redirección si se incluye en login.html u otras páginas
    if (!document.body || document.body.dataset.page !== "admin") {
      return;
    }

    const status = await CoftahCore.checkSystemStatus();
    if (!status.online) return;

    if (!CoftahCore.isLocalFileProtocol()) {
      const session = await CoftahCore.getSession();
      if (!session || !session.user) {
        window.location.replace("login.html");
        return;
      }
      setText("admin-user-email", session.user.email || "");
      setText("admin-user-role", session.user.rol || "admin");
    }

    const appWrapper = $("app-wrapper");
    if (appWrapper) appWrapper.classList.remove("hidden");

    const btnLoadTest = $("btn-load-test-batch");
    const btnProcess = $("btn-process-batch");
    const btnPdf = $("btn-export-pdf");
    const btnZip = $("btn-export-zip");
    const btnLogout = $("btn-logout");
    const fileInput = $("excel-file-input");

    if (btnLoadTest) btnLoadTest.addEventListener("click", loadTestBatch);
    if (btnProcess) btnProcess.addEventListener("click", processAndSaveBatch);
    if (btnPdf) btnPdf.addEventListener("click", handleExportPDF);
    if (btnZip) btnZip.addEventListener("click", handleExportZIP);

    if (btnLogout) {
      btnLogout.addEventListener("click", async () => {
        await CoftahCore.signOut();
        window.location.replace("login.html");
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
          parsedRows = await parseExcelFile(file);
          activePreviewIndex = 0;
          refreshLivePreview();
          setText("batch-count-label", `${parsedRows.length} filas listas`);
          showBanner("info", `Archivo "${file.name}" leído: ${parsedRows.length} registros listos para guardar.`);
        } catch (err) {
          showBanner("error", err.message || "No se pudo leer el archivo Excel.");
        }
      });
    }

    bindBackgroundEditor();
    refreshLivePreview();
    CoftahCore.refreshIcons();
  }

// ==========================================================================
  // 8. INICIALIZACIÓN DEL LOGIN (SOLO EN login.html)
  // ==========================================================================
  function showLoginError(msg) {
    const existing =
      document.getElementById("login-error") ||
      document.getElementById("login-error-box") ||
      document.getElementById("auth-error");
    if (existing) {
      existing.textContent = msg;
      existing.classList.remove("hidden");
      return;
    }
    alert(msg);
  }

  async function initLoginPage() {
    if (!document.body || document.body.dataset.page !== "login") {
      return;
    }

    const status = await CoftahCore.checkSystemStatus();
    if (!status.online) return;

    // Si ya hay sesión válida en servidor, redirigir directo al panel
    try {
      const existing = await CoftahCore.getSession();
      if (existing && existing.user) {
        const dest = existing.user.rol === "superadmin_dev" ? "admin.html" : "admin.html";
        window.location.replace(dest);
        return;
      }
    } catch (_) {}

    const form = document.querySelector("form");
    if (!form) return;

    const emailInput = form.querySelector('input[type="email"], input[name*="email" i]');
    const passInput = form.querySelector('input[type="password"]');
    const submitBtn = form.querySelector('button[type="submit"], button');

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = emailInput ? emailInput.value.trim() : "";
      const password = passInput ? passInput.value : "";

      if (!email || !password) {
        showLoginError("Ingrese su correo y contraseña.");
        return;
      }

      if (submitBtn) submitBtn.disabled = true;

      try {
        const res = await CoftahCore.apiFetch("/api/auth", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });

        if (res && res.token) {
          if (typeof CoftahCore.setSession === "function") {
            CoftahCore.setSession(res.token, res.user);
          } else {
            window.localStorage.setItem("coftah_auth_token", res.token);
            window.localStorage.setItem("coftah_auth_user", JSON.stringify(res.user || {}));
          }
          window.location.replace("admin.html");
          return;
        }

        showLoginError("Respuesta inesperada del servidor al iniciar sesión.");
      } catch (err) {
        showLoginError(err.message || "Correo o contraseña incorrectos.");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  window.addEventListener("DOMContentLoaded", initLoginPage);
  
  window.addEventListener("DOMContentLoaded", initAdminPage);
})(window, document);
