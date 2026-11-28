/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR ADMINISTRATIVO Y ROOT (main-admin.js)
 * Arquitectura: Neon PostgreSQL + Vercel Serverless (/api/auth, /api/admin, /api/control)
 * Gestiona la lógica de:
 *   1) login.html           -> Inicio de sesión corporativo con token firmado.
 *   2) admin.html           -> Carga masiva Excel, sincronización SQL por cédula,
 *                              editor de fondos y descargas PDF/ZIP.
 *   3) control-maestro.html -> Consola Kill Switch exclusiva superadmin_dev.
 * Requiere: coftah-core.js (y motor-plantillas.js en admin.html)
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const DB_CHUNK_SIZE = 100;
  let lastSyncedBatchRows = [];
  let lastSyncedRawSignature = "";

  // ==========================================================================
  // UTILIDADES DE INTERFAZ (PROGRESO Y MENSAJES)
  // ==========================================================================
  function setPasswordToggle(btnId, inputId) {
    const btn = document.getElementById(btnId);
    const input = document.getElementById(inputId);
    if (!btn || !input) return;

    btn.addEventListener("click", () => {
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      btn.innerHTML = `<i data-lucide="${isHidden ? "eye-off" : "eye"}" class="w-4 h-4"></i>`;
      CoftahCore.refreshIcons();
    });
  }

  function showBatchMessage(msg, type = "success") {
    const el = document.getElementById("batch-status-msg");
    if (!el) return;

    const styles = {
      success: "bg-emerald-50 text-emerald-800 border-emerald-200",
      warning: "bg-amber-50 text-amber-900 border-amber-300",
      error: "bg-red-50 text-red-800 border-red-200",
      info: "bg-sky-50 text-coftah-navy border-sky-200"
    };

    el.className = `mt-3 p-3 rounded-xl text-xs font-bold border ${styles[type] || styles.info}`;
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function updateBatchProgress(percent, label) {
    const wrapper = document.getElementById("batch-progress-wrapper");
    const bar = document.getElementById("batch-progress-bar");
    const pctEl = document.getElementById("batch-progress-percent");
    const textEl = document.getElementById("batch-progress-text");
    if (!wrapper || !bar) return;

    wrapper.classList.remove("hidden");
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    bar.style.width = `${clamped}%`;
    if (pctEl) pctEl.textContent = `${clamped}%`;
    if (textEl && label) textEl.textContent = label;
  }

  function hideBatchProgress() {
    const wrapper = document.getElementById("batch-progress-wrapper");
    if (wrapper) wrapper.classList.add("hidden");
  }

  function toggleAdminActionButtons(disabled) {
    ["btn-process-batch", "btn-download-pdf", "btn-download-zip"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = disabled;
    });
  }

  // ==========================================================================
  // MÓDULO 1: LOGIN ADMINISTRATIVO (login.html)
  // ==========================================================================
  async function initLoginPage() {
    setPasswordToggle("toggle-password-btn", "login-password");

    const errorBox = document.getElementById("login-error-box");
    const errorText = document.getElementById("login-error-text");

    if (CoftahCore.isLocalFileProtocol()) {
      if (errorBox && errorText) {
        errorText.textContent =
          "Modo vista local: sube el proyecto a Vercel y configura DATABASE_URL y AUTH_SECRET para iniciar sesión.";
        errorBox.classList.remove("hidden");
      }
      return;
    }

    const session = await CoftahCore.getSession();
    if (session) {
      window.location.replace("admin.html");
      return;
    }

    const form = document.getElementById("login-form");
    const submitBtn = document.getElementById("btn-login-submit");
    const btnText = document.getElementById("login-btn-text");
    if (!form) return;

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (errorBox) errorBox.classList.add("hidden");

      const email = document.getElementById("login-email").value.trim();
      const password = document.getElementById("login-password").value;

      submitBtn.disabled = true;
      if (btnText) btnText.textContent = "Verificando credenciales...";

      try {
        const res = await CoftahCore.apiFetch("/api/auth", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });

        if (!res || !res.token || !res.user) {
          throw new Error("Respuesta inválida del servidor de autenticación.");
        }

        CoftahCore.setSession(res.token, res.user);
        window.location.replace("admin.html");
      } catch (err) {
        if (errorBox && errorText) {
          errorText.textContent = err.message || "Correo o contraseña incorrectos.";
          errorBox.classList.remove("hidden");
        }
        submitBtn.disabled = false;
        if (btnText) btnText.textContent = "Ingresar al Panel Administrador";
      }
    });
  }

  // ==========================================================================
  // MÓDULO 2: PANEL ADMINISTRADOR (admin.html)
  // ==========================================================================
  function getBatchSignature() {
    const raw = (document.getElementById("excel-paste-area")?.value || "").trim();
    const mode = document.getElementById("admin-template-mode")?.value || "AUTO";
    return `${mode}::${raw}`;
  }

  function loadSampleExcelBatch() {
    const sampleRows = [
      "V-18452910\tCarlos Eduardo Méndez\tOperador\tSeguridad en Sulfuro de Hidrógeno (H2S)\t24\t28/11/2026\t28/11/2027",
      "V-26104882\tPedro Luis Castellanos\tOperador\tManejo Seguro de Montacargas y Carga Pesada\t32\t28/11/2026\t28/11/2027",
      "V-29440115\tValeria Sofía Salazar\tSupervisor\tLiderazgo y Supervisión de Operaciones SHA\t40\t28/11/2026\t28/11/2028",
      "V-19883711\tMiguel Ángel Figuera\tEspecialista H2S\tMonitoreo de Atmósferas Peligrosas y H2S\t48\t28/11/2026\t28/11/2027"
    ].join("\n");

    const area = document.getElementById("excel-paste-area");
    if (area) area.value = sampleRows;
    lastSyncedBatchRows = [];
    lastSyncedRawSignature = "";
    refreshAdminLivePreviews();
    showBatchMessage(
      "Cuadro de Excel de prueba cargado. Presiona 'Procesar Tabla y Guardar en Nube' antes de descargar los archivos definitivos.",
      "info"
    );
  }

  function handleExcelFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: "array" });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(firstSheet, {
          header: 1,
          raw: false,
          dateNF: "dd/mm/yyyy"
        });

        const formatted = rows
          .filter((r) => {
            if (!Array.isArray(r) || r.length < 4) return false;
            const firstCol = String(r[0] || "").trim().toLowerCase();
            return firstCol !== "" && !firstCol.includes("cedula") && !firstCol.includes("cédula");
          })
          .map((r) => {
            const cols = [];
            for (let i = 0; i < 7; i++) {
              cols.push(r[i] !== undefined && r[i] !== null ? String(r[i]).trim() : "");
            }
            return cols.join("\t");
          })
          .join("\n");

        document.getElementById("excel-paste-area").value = formatted;
        lastSyncedBatchRows = [];
        lastSyncedRawSignature = "";
        refreshAdminLivePreviews();
        showBatchMessage(
          `Archivo '${file.name}' leído correctamente (${
            formatted ? formatted.split("\n").length : 0
          } filas). Presione 'Procesar Tabla y Guardar en Nube' para sincronizar los expedientes QR.`,
          "info"
        );
      } catch (err) {
        console.error("[COFTAH ADMIN] Error leyendo Excel:", err);
        showBatchMessage("No se pudo leer el archivo Excel. Verifique que sea un .xlsx o .csv válido.", "error");
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function parseBatchTextarea() {
    const raw = (document.getElementById("excel-paste-area")?.value || "").trim();
    if (!raw) return [];

    const forcedMode = document.getElementById("admin-template-mode")?.value || "AUTO";
    const lines = raw.split(/\r?\n/);
    const todayDMY = CoftahCore.formatDateDMY(new Date(), "01/01/2026");
    const parsed = [];

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      const cols = trimmed.includes("\t") ? trimmed.split("\t") : trimmed.split(/[;,|]/);
      if (cols.length < 4) return;

      const rawCedula = String(cols[0] || "").trim();
      if (rawCedula.toLowerCase().includes("cedula") || rawCedula.toLowerCase().includes("cédula")) {
        return;
      }

      const cedula = CoftahCore.normalizeCedula(rawCedula);
      const nombre = String(cols[1] || "").trim();
      if (!cedula || !nombre) return;

      const perfilExcel = String(cols[2] || "Operador").trim() || "Operador";
      const perfil = forcedMode === "AUTO" ? perfilExcel : forcedMode;
      const formacion = String(cols[3] || "Formación Integral COFTAH").trim();
      const horas = parseInt(String(cols[4] || "24").replace(/[^0-9]/g, ""), 10) || 24;
      const emisionRaw = String(cols[5] || todayDMY).trim();
      const vencimientoRaw = String(cols[6] || "").trim();

      const fechaEmisionISO = CoftahCore.toISODate(emisionRaw) || CoftahCore.toISODate(new Date());
      const fechaVencimientoISO = CoftahCore.toISODate(vencimientoRaw);

      parsed.push({
        cedula,
        nombre,
        perfil,
        formacion,
        horas,
        emision: CoftahCore.formatDateDMY(fechaEmisionISO, todayDMY),
        vencimiento: fechaVencimientoISO ? CoftahCore.formatDateDMY(fechaVencimientoISO, "") : "",
        fecha_emision_iso: fechaEmisionISO,
        fecha_vencimiento_iso: fechaVencimientoISO,
        codigo: CoftahCore.generateCertificateCode(idx),
        hash: ""
      });
    });

    return parsed;
  }

  /**
   * Envía el lote en bloques de DB_CHUNK_SIZE hacia POST /api/admin (Neon PostgreSQL).
   * Conserva el qr_hash histórico si la cédula ya existe y asigna el hash oficial a cada fila.
   */
  async function processExcelBatch() {
    const rows = parseBatchTextarea();
    if (rows.length === 0) {
      showBatchMessage("Primero cargue un archivo Excel o pegue al menos una fila válida.", "warning");
      return;
    }

    toggleAdminActionButtons(true);
    updateBatchProgress(5, `Preparando ${rows.length} registros para sincronizar con Neon...`);

    try {
      const resolvedHashes = {};
      let totalNewPeople = 0;
      let totalUpdatedPeople = 0;
      let totalCerts = 0;
      const totalChunks = Math.ceil(rows.length / DB_CHUNK_SIZE);

      for (let i = 0; i < rows.length; i += DB_CHUNK_SIZE) {
        const chunkIndex = Math.floor(i / DB_CHUNK_SIZE) + 1;
        const slice = rows.slice(i, i + DB_CHUNK_SIZE);

        const payload = slice.map((r) => ({
          cedula: r.cedula,
          nombre: r.nombre,
          perfil: r.perfil,
          formacion: r.formacion,
          horas: r.horas,
          fecha_emision_iso: r.fecha_emision_iso,
          fecha_vencimiento_iso: r.fecha_vencimiento_iso,
          codigo: r.codigo
        }));

        const res = await CoftahCore.apiFetch("/api/admin", {
          method: "POST",
          body: JSON.stringify({ rows: payload })
        });

        if (res && res.hashByCedula) {
          Object.assign(resolvedHashes, res.hashByCedula);
        }
        totalNewPeople += Number(res?.newPeopleCount || 0);
        totalUpdatedPeople += Number(res?.updatedPeopleCount || 0);
        totalCerts += Number(res?.insertedCerts || slice.length);

        const pct = 5 + ((i + slice.length) / rows.length) * 95;
        updateBatchProgress(
          pct,
          `Sincronizando bloque ${chunkIndex} de ${totalChunks} (${Math.min(i + slice.length, rows.length)}/${rows.length} registros)...`
        );
      }

      // Asignar a cada fila su qr_hash definitivo confirmado por Neon
      rows.forEach((r) => {
        r.hash = resolvedHashes[r.cedula] || CoftahCore.generateParticipantHash(r.nombre);
      });

      lastSyncedBatchRows = rows;
      lastSyncedRawSignature = getBatchSignature();

      updateBatchProgress(100, "Sincronización con Neon completada.");
      refreshAdminLivePreviews();
      showBatchMessage(
        `Lote guardado en Neon con éxito: ${totalNewPeople} participantes nuevos, ${totalUpdatedPeople} expedientes actualizados y ${totalCerts} formaciones registradas. Ya puedes descargar el PDF consolidado y el ZIP con los QR activos.`,
        "success"
      );

      setTimeout(hideBatchProgress, 2500);
    } catch (err) {
      console.error("[COFTAH ADMIN] Error procesando lote:", err);
      hideBatchProgress();

      if (err.status === 401) {
        CoftahCore.clearSession();
        window.location.replace("login.html");
        return;
      }
      if (err.status === 503 && err.payload?.config) {
        CoftahCore.applyGlobalLockScreen(err.payload.config);
        return;
      }

      showBatchMessage(
        `Error al guardar en la base de datos: ${err.message || "Verifique su sesión y conexión."}`,
        "error"
      );
    } finally {
      toggleAdminActionButtons(false);
    }
  }

  function getRowsForExport() {
    const currentSig = getBatchSignature();
    if (lastSyncedBatchRows.length > 0 && lastSyncedRawSignature === currentSig) {
      return lastSyncedBatchRows;
    }

    const parsed = parseBatchTextarea();
    if (parsed.length === 0) {
      showBatchMessage("El cuadro de Excel está vacío. Cargue o pegue datos primero.", "warning");
      return null;
    }

    const proceedWithoutSave = window.confirm(
      "Aviso: Los registros actuales aún no se han guardado en la nube.\n\n" +
        "Para que los códigos QR impresos abran el expediente real al escanearse, pulsa CANCELAR y haz clic primero en 'Procesar Tabla y Guardar en Nube'.\n\n" +
        "¿Deseas generar una descarga de vista previa sin guardar todavía?"
    );

    if (!proceedWithoutSave) return null;

    const tempHashMap = new Map();
    parsed.forEach((r) => {
      if (!tempHashMap.has(r.cedula)) {
        tempHashMap.set(r.cedula, CoftahCore.generateParticipantHash(r.nombre));
      }
      r.hash = tempHashMap.get(r.cedula);
    });
    return parsed;
  }

  async function handleDownloadConsolidatedPDF() {
    if (!window.CoftahTemplates) {
      showBatchMessage("El archivo motor-plantillas.js aún no está cargado.", "error");
      return;
    }
    const rows = getRowsForExport();
    if (!rows) return;

    toggleAdminActionButtons(true);
    updateBatchProgress(5, "Preparando PDF consolidado de certificados...");

    try {
      await window.CoftahTemplates.exportConsolidatedCertificatesPDF(rows, (done, total) => {
        const pct = (done / total) * 100;
        updateBatchProgress(pct, `Estampando certificado ${done} de ${total}...`);
      });
      showBatchMessage(
        `Se descargó 1 archivo PDF consolidado con ${rows.length} certificados listos para imprimir.`,
        "success"
      );
    } catch (err) {
      console.error("[COFTAH ADMIN] Error generando PDF:", err);
      showBatchMessage("Ocurrió un error al generar el PDF consolidado.", "error");
    } finally {
      toggleAdminActionButtons(false);
      setTimeout(hideBatchProgress, 2000);
    }
  }

  async function handleDownloadCredentialsZIP() {
    if (!window.CoftahTemplates) {
      showBatchMessage("El archivo motor-plantillas.js aún no está cargado.", "error");
      return;
    }
    const rows = getRowsForExport();
    if (!rows) return;

    toggleAdminActionButtons(true);
    updateBatchProgress(5, "Generando credenciales individuales y comprimiendo .ZIP...");

    try {
      await window.CoftahTemplates.exportIndividualCredentialsZIP(rows, (done, total) => {
        const pct = (done / total) * 100;
        updateBatchProgress(pct, `Empaquetando credencial ${done} de ${total}...`);
      });
      showBatchMessage(
        `Se descargó el archivo .ZIP con ${rows.length} credenciales individuales separadas por cédula.`,
        "success"
      );
    } catch (err) {
      console.error("[COFTAH ADMIN] Error generando ZIP:", err);
      showBatchMessage("Ocurrió un error al generar el archivo .ZIP de credenciales.", "error");
    } finally {
      toggleAdminActionButtons(false);
      setTimeout(hideBatchProgress, 2000);
    }
  }

  // ==========================================================================
  // EDITOR DE FONDOS DE PLANTILLAS Y VISTAS PREVIAS (CONECTADO A motor-plantillas.js)
  // ==========================================================================
  function getPreviewSampleData() {
    const selectedRole = document.getElementById("preview-template-select")?.value || "Operador";
    const rows = lastSyncedBatchRows.length > 0 ? lastSyncedBatchRows : parseBatchTextarea();
    const first = rows[0] || {
      cedula: "V-18452910",
      nombre: "Carlos Eduardo Méndez",
      formacion: "Seguridad en Sulfuro de Hidrógeno (H2S)",
      horas: 24,
      emision: CoftahCore.formatDateDMY(new Date()),
      vencimiento: "28/11/2027",
      codigo: "CERT-2026-8841",
      hash: "COF-8841-CM"
    };

    return {
      ...first,
      perfil: selectedRole,
      hash: first.hash || "COF-8841-CM"
    };
  }

  function refreshAdminLivePreviews() {
    if (!window.CoftahTemplates) return;
    window.CoftahTemplates.drawLivePreviews(getPreviewSampleData());
  }

  function updateBackgroundStatusLabels() {
    if (!window.CoftahTemplates) return;
    const role = document.getElementById("bg-editor-role")?.value || "Operador";
    const certStatus = document.getElementById("bg-cert-status");
    const credStatus = document.getElementById("bg-cred-status");

    if (certStatus) {
      certStatus.textContent = window.CoftahTemplates.hasCustomBackground(role, "cert")
        ? `Fondo personalizado ACTIVO para certificados de ${role}.`
        : "Usando diseño institucional base de COFTAH.";
    }
    if (credStatus) {
      credStatus.textContent = window.CoftahTemplates.hasCustomBackground(role, "cred")
        ? `Fondo personalizado ACTIVO para credenciales de ${role}.`
        : "Usando diseño institucional base de COFTAH.";
    }
  }

  function initBackgroundEditorControls() {
    const roleSelect = document.getElementById("bg-editor-role");
    const previewSelect = document.getElementById("preview-template-select");
    const certInput = document.getElementById("bg-cert-input");
    const credInput = document.getElementById("bg-cred-input");
    const clearCertBtn = document.getElementById("btn-clear-bg-cert");
    const clearCredBtn = document.getElementById("btn-clear-bg-cred");
    const cleanToggle = document.getElementById("bg-clean-overlay-toggle");
    const statusBanner = document.getElementById("bg-editor-status");

    function flashEditorNote(msg) {
      if (!statusBanner) return;
      statusBanner.textContent = msg;
      setTimeout(() => {
        if (statusBanner.textContent === msg) statusBanner.textContent = "";
      }, 3500);
    }

    if (roleSelect) {
      roleSelect.addEventListener("change", () => {
        if (previewSelect) previewSelect.value = roleSelect.value;
        if (certInput) certInput.value = "";
        if (credInput) credInput.value = "";
        updateBackgroundStatusLabels();
        refreshAdminLivePreviews();
      });
    }

    if (previewSelect) {
      previewSelect.addEventListener("change", () => {
        if (roleSelect) roleSelect.value = previewSelect.value;
        updateBackgroundStatusLabels();
        refreshAdminLivePreviews();
      });
    }

    function bindImageUpload(inputEl, docType, labelText) {
      if (!inputEl) return;
      inputEl.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file || !window.CoftahTemplates) return;
        const role = roleSelect?.value || "Operador";
        const reader = new FileReader();
        reader.onload = async (ev) => {
          await window.CoftahTemplates.setCustomBackground(role, docType, ev.target.result);
          updateBackgroundStatusLabels();
          refreshAdminLivePreviews();
          flashEditorNote(`Fondo de ${labelText} actualizado para el perfil ${role}.`);
        };
        reader.readAsDataURL(file);
      });
    }

    bindImageUpload(certInput, "cert", "Certificado");
    bindImageUpload(credInput, "cred", "Credencial");

    if (clearCertBtn) {
      clearCertBtn.addEventListener("click", () => {
        if (!window.CoftahTemplates) return;
        const role = roleSelect?.value || "Operador";
        window.CoftahTemplates.clearCustomBackground(role, "cert");
        if (certInput) certInput.value = "";
        updateBackgroundStatusLabels();
        refreshAdminLivePreviews();
        flashEditorNote(`Certificado de ${role} restaurado al diseño base.`);
      });
    }

    if (clearCredBtn) {
      clearCredBtn.addEventListener("click", () => {
        if (!window.CoftahTemplates) return;
        const role = roleSelect?.value || "Operador";
        window.CoftahTemplates.clearCustomBackground(role, "cred");
        if (credInput) credInput.value = "";
        updateBackgroundStatusLabels();
        refreshAdminLivePreviews();
        flashEditorNote(`Credencial de ${role} restaurada al diseño base.`);
      });
    }

    if (cleanToggle) {
      cleanToggle.addEventListener("change", () => {
        if (!window.CoftahTemplates) return;
        window.CoftahTemplates.setCleanOverlayMode(cleanToggle.checked);
        refreshAdminLivePreviews();
      });
      if (window.CoftahTemplates) {
        cleanToggle.checked = window.CoftahTemplates.getCleanOverlayMode();
      }
    }

    updateBackgroundStatusLabels();
  }

  async function initAdminPage() {
    const guardScreen = document.getElementById("auth-guard-screen");
    const appWrapper = document.getElementById("app-wrapper");

    const session = await CoftahCore.getSession();
    if (!session) {
      window.location.replace("login.html");
      return;
    }

    const emailEl = document.getElementById("admin-user-email");
    if (emailEl) emailEl.textContent = session.user.email || "Administrador";
    if (guardScreen) guardScreen.classList.add("hidden");
    if (appWrapper) appWrapper.classList.remove("hidden");

    document.getElementById("btn-logout")?.addEventListener("click", async () => {
      await CoftahCore.signOut();
      window.location.replace("login.html");
    });

    document.getElementById("btn-load-sample")?.addEventListener("click", loadSampleExcelBatch);
    document.getElementById("excel-file-input")?.addEventListener("change", handleExcelFileUpload);
    document.getElementById("btn-process-batch")?.addEventListener("click", processExcelBatch);
    document.getElementById("btn-download-pdf")?.addEventListener("click", handleDownloadConsolidatedPDF);
    document.getElementById("btn-download-zip")?.addEventListener("click", handleDownloadCredentialsZIP);

    document.getElementById("excel-paste-area")?.addEventListener("input", () => {
      refreshAdminLivePreviews();
    });

    initBackgroundEditorControls();
    refreshAdminLivePreviews();
    CoftahCore.refreshIcons();
  }

  // ==========================================================================
  // MÓDULO 3: CONTROL MAESTRO DEL DESARROLLADOR (control-maestro.html)
  // ==========================================================================
  function showDevFeedback(msg, isError = false) {
    const box = document.getElementById("dev-feedback-box");
    const text = document.getElementById("dev-feedback-text");
    if (!box || !text) return;

    box.className = isError
      ? "p-3.5 rounded-xl text-xs font-bold border flex items-center gap-2 bg-red-50 text-red-800 border-red-200"
      : "p-3.5 rounded-xl text-xs font-bold border flex items-center gap-2 bg-emerald-50 text-emerald-800 border-emerald-200";
    text.textContent = msg;
    box.classList.remove("hidden");
    CoftahCore.refreshIcons();
  }

  function paintDevStatusUI(config) {
    const devBadge = document.getElementById("dev-lock-badge");
    const titleInput = document.getElementById("dev-custom-title");
    const codeInput = document.getElementById("dev-custom-code");
    const msgInput = document.getElementById("dev-custom-msg");
    const updatedEl = document.getElementById("dev-last-updated");

    if (!config) return;

    const isOnline = String(config.estado || "ONLINE").toUpperCase() === "ONLINE";
    CoftahCore.updateStatusPill(isOnline, isOnline ? "ONLINE" : "APAGADO");

    if (devBadge) {
      if (isOnline) {
        devBadge.textContent = "SISTEMA ACTIVO";
        devBadge.className =
          "self-start sm:self-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shrink-0";
      } else {
        devBadge.textContent = "SISTEMA APAGADO";
        devBadge.className =
          "self-start sm:self-center px-3 py-1 rounded-full text-xs font-bold bg-red-500/20 text-red-300 border border-red-500/40 shrink-0";
      }
    }

    if (titleInput && config.titulo_bloqueo) titleInput.value = config.titulo_bloqueo;
    if (codeInput && config.codigo_error) codeInput.value = config.codigo_error;
    if (msgInput && config.mensaje_bloqueo) msgInput.value = config.mensaje_bloqueo;
    if (updatedEl && config.actualizado_en) {
      updatedEl.textContent = `Última actualización: ${new Date(config.actualizado_en).toLocaleString("es-VE")}`;
    }
  }

  function unlockDevControlsUI(user, config) {
    document.getElementById("dev-auth-gate")?.classList.add("hidden");
    document.getElementById("dev-controls-panel")?.classList.remove("hidden");
    document.getElementById("btn-dev-logout")?.classList.remove("hidden");

    const emailEl = document.getElementById("dev-user-email");
    if (emailEl) emailEl.textContent = user.email || "superadmin_dev";

    paintDevStatusUI(config);
    CoftahCore.refreshIcons();
  }

  async function updateSystemControlRecord(patch) {
    const res = await CoftahCore.apiFetch("/api/control", {
      method: "POST",
      body: JSON.stringify(patch)
    });
    return res.config || res;
  }

  async function initControlMaestroPage(initialStatus) {
    setPasswordToggle("toggle-dev-password", "dev-password");
    paintDevStatusUI(initialStatus.config);

    const errorBox = document.getElementById("dev-error-box");
    const errorText = document.getElementById("dev-error-text");

    if (CoftahCore.isLocalFileProtocol()) {
      if (errorBox && errorText) {
        errorText.textContent =
          "Modo vista local: despliega en Vercel para operar el interruptor remoto contra Neon.";
        errorBox.classList.remove("hidden");
      }
      return;
    }

    const existingSession = await CoftahCore.getSession();
    if (existingSession && CoftahCore.isDeveloperUser(existingSession.user)) {
      unlockDevControlsUI(existingSession.user, initialStatus.config);
    }

    const form = document.getElementById("dev-login-form");
    const loginBtn = document.getElementById("btn-dev-login");
    const loginText = document.getElementById("dev-login-text");

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (errorBox) errorBox.classList.add("hidden");

      const email = document.getElementById("dev-email").value.trim();
      const password = document.getElementById("dev-password").value;

      loginBtn.disabled = true;
      if (loginText) loginText.textContent = "Validando rol superadmin_dev...";

      try {
        const res = await CoftahCore.apiFetch("/api/auth", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });

        if (!res || !res.token || !res.user) {
          throw new Error("Credenciales inválidas.");
        }

        if (!CoftahCore.isDeveloperUser(res.user)) {
          CoftahCore.clearSession();
          throw new Error(
            "Acceso denegado: esta cuenta no posee el rol 'superadmin_dev' en la base de datos."
          );
        }

        CoftahCore.setSession(res.token, res.user);
        const freshStatus = await CoftahCore.checkSystemStatus();
        unlockDevControlsUI(res.user, freshStatus.config);
      } catch (err) {
        if (errorBox && errorText) {
          errorText.textContent = err.message || "Error de autenticación.";
          errorBox.classList.remove("hidden");
        }
      } finally {
        loginBtn.disabled = false;
        if (loginText) loginText.textContent = "Desbloquear Consola Maestra";
      }
    });

    document.getElementById("btn-dev-logout")?.addEventListener("click", async () => {
      await CoftahCore.signOut();
      window.location.reload();
    });

    const btnOn = document.getElementById("btn-power-on");
    const btnOff = document.getElementById("btn-power-off");
    const btnSaveTexts = document.getElementById("btn-save-lock-texts");

    function setDevButtonsDisabled(state) {
      [btnOn, btnOff, btnSaveTexts].forEach((b) => {
        if (b) b.disabled = state;
      });
    }

    function readLockTextInputs() {
      return {
        titulo_bloqueo:
          document.getElementById("dev-custom-title").value.trim() ||
          "Plataforma Temporalmente Suspendida",
        codigo_error: document.getElementById("dev-custom-code").value.trim() || "SYS_DEV_LOCK_503",
        mensaje_bloqueo: document.getElementById("dev-custom-msg").value.trim()
      };
    }

    btnOn?.addEventListener("click", async () => {
      setDevButtonsDisabled(true);
      try {
        const updated = await updateSystemControlRecord({
          estado: "ONLINE",
          ...readLockTextInputs()
        });
        paintDevStatusUI(updated);
        showDevFeedback(
          "Plataforma ENCENDIDA (ONLINE). Todas las consultas QR, buscador y panel admin están operativos."
        );
      } catch (err) {
        showDevFeedback(`No se pudo encender el sistema: ${err.message}`, true);
      } finally {
        setDevButtonsDisabled(false);
      }
    });

    btnOff?.addEventListener("click", async () => {
      const confirmed = window.confirm(
        "¿Confirmas que deseas APAGAR COFTAH ACREDITADOS ahora mismo?\n\n" +
          "Se bloquearán de inmediato el escaneo de QR, el buscador de empresas y el panel administrador."
      );
      if (!confirmed) return;

      setDevButtonsDisabled(true);
      try {
        const updated = await updateSystemControlRecord({
          estado: "OFFLINE",
          ...readLockTextInputs()
        });
        paintDevStatusUI(updated);
        showDevFeedback(
          "Plataforma APAGADA (OFFLINE). El bloqueo global ya se encuentra activo en todas las páginas."
        );
      } catch (err) {
        showDevFeedback(`No se pudo apagar el sistema: ${err.message}`, true);
      } finally {
        setDevButtonsDisabled(false);
      }
    });

    btnSaveTexts?.addEventListener("click", async () => {
      setDevButtonsDisabled(true);
      try {
        const updated = await updateSystemControlRecord(readLockTextInputs());
        paintDevStatusUI(updated);
        showDevFeedback("Textos y código de estado del bloqueo guardados correctamente.");
      } catch (err) {
        showDevFeedback(`Error guardando textos: ${err.message}`, true);
      } finally {
        setDevButtonsDisabled(false);
      }
    });
  }

  // ==========================================================================
  // ARRANQUE PRINCIPAL SEGÚN PÁGINA ACTIVA
  // ==========================================================================
  window.addEventListener("DOMContentLoaded", async () => {
    const page = document.body?.dataset?.page || "";
    const status = await CoftahCore.checkSystemStatus();

    if (page === "control-maestro") {
      await initControlMaestroPage(status);
      return;
    }

    if (!status.online) {
      document.getElementById("auth-guard-screen")?.classList.add("hidden");
      return;
    }

    if (page === "login") {
      await initLoginPage();
    } else if (page === "admin") {
      await initAdminPage();
    }
  });
})(window, document);