/**
 * ============================================================================
 * COFTAH ACREDITADOS - LOGIN, PANEL ADMINISTRADOR Y GUARDIA SUPER ADMIN
 * Archivo: main-admin.js
 * Páginas gestionadas:
 *   - login.html           -> Autenticación y redirección por rol / ?next=
 *   - admin.html           -> Carga masiva Excel (10 cols), vista previa
 *                             horizontal (1100x850), selector de esquina QR
 *                             y exportación PDF/ZIP
 *   - control-maestro.html -> Validación de sesión y rol superadmin_dev
 * Requiere: coftah-core.js (y motor-plantillas.js + XLSX en admin.html)
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const CHUNK_SIZE = 200;
  const TOKEN_KEYS = ["coftah_auth_token", "coftah_token"];
  const USER_KEYS = ["coftah_auth_user", "coftah_user"];

  let parsedRows = [];
  let savedRows = [];
  let activePreviewIndex = 0;

  // ==========================================================================
  // 1. UTILIDADES DE INTERFAZ, RED Y SESIÓN
  // ==========================================================================
  function $(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function detectCurrentPage() {
    const dp = String(
      (document.body && document.body.dataset && document.body.dataset.page) || ""
    ).toLowerCase();
    const path = String(window.location.pathname || "").toLowerCase();

    if (dp === "login" || path.endsWith("/login.html") || path.endsWith("/login")) {
      return "login";
    }
    if (
      dp === "control" ||
      dp === "control-maestro" ||
      dp === "superadmin" ||
      path.includes("control-maestro")
    ) {
      return "control";
    }
    if (dp === "admin" || path.endsWith("/admin.html") || path.endsWith("/admin")) {
      return "admin";
    }
    return "other";
  }

  function readAuthToken() {
    try {
      if (window.CoftahCore && typeof CoftahCore.getToken === "function") {
        const coreToken = CoftahCore.getToken();
        if (coreToken) return String(coreToken).trim();
      }
    } catch (_) {}

    for (const key of TOKEN_KEYS) {
      try {
        const val = window.localStorage.getItem(key);
        if (val) return String(val).trim();
      } catch (_) {}
    }
    return "";
  }

  function saveAuthSession(token, user) {
    if (!token) return;
    try {
      if (window.CoftahCore) {
        if (typeof CoftahCore.setSession === "function") {
          CoftahCore.setSession(token, user);
        } else if (typeof CoftahCore.saveSession === "function") {
          CoftahCore.saveSession(token, user);
        } else if (typeof CoftahCore.setToken === "function") {
          CoftahCore.setToken(token);
        }
      }
    } catch (_) {}

    for (const key of TOKEN_KEYS) {
      try {
        window.localStorage.setItem(key, token);
      } catch (_) {}
    }
    for (const key of USER_KEYS) {
      try {
        window.localStorage.setItem(key, JSON.stringify(user || {}));
      } catch (_) {}
    }
  }

  function clearAuthSession() {
    try {
      if (window.CoftahCore && typeof CoftahCore.clearSession === "function") {
        CoftahCore.clearSession();
      }
    } catch (_) {}

    for (const key of [...TOKEN_KEYS, ...USER_KEYS]) {
      try {
        window.localStorage.removeItem(key);
      } catch (_) {}
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { ...(options.headers || {}) };
      if (options.body && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }

      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal
      });

      let data = {};
      try {
        data = await response.json();
      } catch (_) {
        data = {};
      }
      return { ok: response.ok, status: response.status, data };
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("El servidor tardó demasiado en responder. Intente nuevamente.");
      }
      throw new Error("No se pudo conectar con el servidor. Verifique su conexión.");
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkSystemStatusSafe() {
    if (!window.CoftahCore || typeof CoftahCore.checkSystemStatus !== "function") {
      return { online: true };
    }
    try {
      return await Promise.race([
        CoftahCore.checkSystemStatus(),
        new Promise((resolve) => setTimeout(() => resolve({ online: true, timedOut: true }), 8000))
      ]);
    } catch (_) {
      return { online: true };
    }
  }

  async function validateSessionOnServer(token) {
    if (!token) return { status: "missing", user: null, error: "" };
    try {
      const res = await fetchWithTimeout(
        "/api/auth",
        {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` }
        },
        10000
      );

      if (res.status === 401 || res.status === 403) {
        return {
          status: "invalid",
          user: null,
          error: (res.data && res.data.error) || "Sesión expirada o inválida."
        };
      }

      if (!res.ok) {
        return {
          status: "error",
          user: null,
          error: (res.data && res.data.error) || `Error verificando sesión (${res.status}).`
        };
      }

      if (res.data && res.data.authenticated && res.data.user) {
        return { status: "valid", user: res.data.user, error: "" };
      }

      return { status: "invalid", user: null, error: "Sesión no válida." };
    } catch (err) {
      return {
        status: "error",
        user: null,
        error: err.message || "Error de conexión al validar la sesión."
      };
    }
  }

  function isLocalFile() {
    return (
      window.location.protocol === "file:" ||
      (window.CoftahCore &&
        typeof CoftahCore.isLocalFileProtocol === "function" &&
        CoftahCore.isLocalFileProtocol())
    );
  }

  function refreshIconsSafe() {
    if (window.CoftahCore && typeof CoftahCore.refreshIcons === "function") {
      CoftahCore.refreshIcons();
    }
  }

  function hideAuthLoadingOverlays() {
    const knownIds = [
      "auth-loading",
      "auth-loader",
      "auth-loading-overlay",
      "auth-loading-screen",
      "auth-guard",
      "auth-guard-overlay",
      "auth-overlay",
      "auth-check-overlay",
      "auth-shield",
      "session-overlay",
      "session-loader",
      "loading-overlay",
      "loading-screen",
      "page-loader",
      "preloader",
      "spinner-overlay"
    ];

    knownIds.forEach((id) => {
      const el = $(id);
      if (el && el.id !== "global-lock-screen" && el.id !== "coftah-access-notice") {
        el.classList.add("hidden");
        el.style.display = "none";
      }
    });

    const textRe =
      /verificando credenciales|validando sesi[oó]n|verificando sesi[oó]n|verificando acceso|verificando permisos/i;

    const candidates = [];
    document.querySelectorAll("div, section").forEach((el) => {
      if (
        el.id === "app-wrapper" ||
        el.id === "global-lock-screen" ||
        el.id === "coftah-access-notice" ||
        el.querySelector("form, canvas, table, #app-wrapper, #global-lock-screen")
      ) {
        return;
      }

      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 260 || !textRe.test(txt)) return;

      const cs = window.getComputedStyle(el);
      const isOverlay =
        cs.position === "fixed" ||
        cs.position === "absolute" ||
        el.classList.contains("fixed") ||
        el.classList.contains("inset-0") ||
        el.classList.contains("min-h-screen") ||
        el.classList.contains("h-screen") ||
        el.parentElement === document.body;

      if (isOverlay) {
        candidates.push(el);
      }
    });

    candidates.forEach((el) => {
      el.classList.add("hidden");
      el.style.display = "none";
    });
  }

  function revealAppWrapper() {
    hideAuthLoadingOverlays();

    const wrapperIds = [
      "app-wrapper",
      "admin-wrapper",
      "admin-app",
      "admin-main",
      "admin-content",
      "control-wrapper",
      "control-app",
      "control-main",
      "control-content"
    ];

    wrapperIds.forEach((id) => {
      const el = $(id);
      if (el) {
        el.classList.remove("hidden");
        if (el.style.display === "none") {
          el.style.display = "";
        }
      }
    });
  }

  function showBlockingNotice(title, message, actions = []) {
    hideAuthLoadingOverlays();

    let box = $("coftah-access-notice");
    if (!box) {
      box = document.createElement("div");
      box.id = "coftah-access-notice";
      box.className =
        "fixed inset-0 z-50 flex items-center justify-center p-6 bg-slate-900/90 backdrop-blur-sm";
      document.body.appendChild(box);
    }

    box.innerHTML = "";
    const card = document.createElement("div");
    card.className =
      "w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border-t-4 border-amber-400 text-center";

    const h2 = document.createElement("h2");
    h2.className = "text-lg font-bold text-slate-900 mb-2";
    h2.textContent = title;

    const p = document.createElement("p");
    p.className = "text-sm text-slate-600 mb-5";
    p.textContent = message;

    const btnRow = document.createElement("div");
    btnRow.className = "flex flex-col sm:flex-row gap-2 justify-center";

    actions.forEach((act) => {
      if (act.href) {
        const a = document.createElement("a");
        a.href = act.href;
        a.textContent = act.label;
        a.className =
          "px-4 py-2 rounded-lg text-sm font-semibold bg-sky-700 text-white hover:bg-sky-800";
        btnRow.appendChild(a);
      } else if (typeof act.action === "function") {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = act.label;
        b.className =
          "px-4 py-2 rounded-lg text-sm font-semibold border border-slate-300 text-slate-700 hover:bg-slate-100";
        b.addEventListener("click", act.action);
        btnRow.appendChild(b);
      }
    });

    card.appendChild(h2);
    card.appendChild(p);
    card.appendChild(btnRow);
    box.appendChild(card);
  }

  function showBanner(type, message) {
    const box = $("admin-feedback-box") || $("upload-status-box") || $("batch-status-msg");
    if (!box) {
      if (type === "error") console.error("[COFTAH ADMIN]", message);
      return;
    }
    box.classList.remove(
      "hidden",
      "bg-emerald-50",
      "text-emerald-800",
      "border-emerald-300",
      "bg-red-50",
      "text-red-800",
      "border-red-300",
      "bg-amber-50",
      "text-amber-900",
      "border-amber-300"
    );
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
  // 2. RESOLUCIÓN DE DESTINO TRAS LOGIN (admin vs superadmin_dev)
  // ==========================================================================
  function getRequestedTarget() {
    const params = new URLSearchParams(window.location.search);
    const raw = (
      params.get("next") ||
      params.get("redirect") ||
      params.get("return") ||
      params.get("from") ||
      ""
    )
      .trim()
      .toLowerCase();

    if (raw.includes("control-maestro")) return "control-maestro.html";
    if (raw.includes("admin")) return "admin.html";
    return "";
  }

  function resolveDestination(user) {
    const isSuperAdmin = Boolean(user && user.rol === "superadmin_dev");
    const requested = getRequestedTarget();

    if (requested === "control-maestro.html") {
      if (!isSuperAdmin) {
        return {
          allowed: false,
          url: "",
          error:
            "Acceso denegado: esta cuenta no tiene rol superadmin_dev para entrar a Control Maestro."
        };
      }
      return { allowed: true, url: "control-maestro.html", error: "" };
    }

    if (requested === "admin.html") {
      return { allowed: true, url: "admin.html", error: "" };
    }

    return {
      allowed: true,
      url: isSuperAdmin ? "control-maestro.html" : "admin.html",
      error: ""
    };
  }

  // ==========================================================================
  // 3. PÁGINA DE LOGIN (login.html)
  // ==========================================================================
  function showLoginError(form, message) {
    const existing =
      $("login-error") || $("login-error-box") || $("auth-error") || $("login-alert");
    if (existing) {
      existing.textContent = message;
      existing.classList.remove("hidden");
      return;
    }

    let fallback = $("coftah-inline-login-error");
    if (!fallback && form) {
      fallback = document.createElement("div");
      fallback.id = "coftah-inline-login-error";
      fallback.className =
        "mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700";
      form.prepend(fallback);
    }
    if (fallback) {
      fallback.textContent = message;
      fallback.classList.remove("hidden");
    } else {
      alert(message);
    }
  }

  function clearLoginError() {
    [
      $("login-error"),
      $("login-error-box"),
      $("auth-error"),
      $("login-alert"),
      $("coftah-inline-login-error")
    ].forEach((el) => {
      if (el) el.classList.add("hidden");
    });
  }

  async function initLoginPage() {
    const form = $("login-form") || document.querySelector("form");
    if (!form) return;

    const emailInput = form.querySelector('input[type="email"], input[name*="email" i]');
    const passInput = form.querySelector('input[type="password"]');
    const submitBtn =
      form.querySelector('button[type="submit"]') ||
      form.querySelector('button:not([type="button"])') ||
      form.querySelector("button");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearLoginError();

      const email = emailInput ? emailInput.value.trim() : "";
      const password = passInput ? passInput.value : "";

      if (!email || !password) {
        showLoginError(form, "Ingrese su correo y contraseña.");
        return;
      }

      const originalHtml = submitBtn ? submitBtn.innerHTML : "";
      let navigating = false;

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Verificando...";
      }

      try {
        const res = await fetchWithTimeout(
          "/api/auth",
          {
            method: "POST",
            body: JSON.stringify({ email, password })
          },
          12000
        );

        if (!res.ok) {
          showLoginError(
            form,
            (res.data && res.data.error) || "Correo o contraseña incorrectos."
          );
          return;
        }

        if (!res.data || !res.data.token || !res.data.user) {
          showLoginError(form, "Respuesta inesperada del servidor al iniciar sesión.");
          return;
        }

        const route = resolveDestination(res.data.user);
        if (!route.allowed) {
          showLoginError(form, route.error);
          return;
        }

        saveAuthSession(res.data.token, res.data.user);
        navigating = true;
        window.location.replace(route.url);
      } catch (err) {
        showLoginError(form, err.message || "Error conectando con el servidor.");
      } finally {
        if (!navigating && submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalHtml;
        }
      }
    });

    checkSystemStatusSafe().then(() => refreshIconsSafe());

    const existingToken = readAuthToken();
    if (existingToken && !isLocalFile()) {
      const check = await validateSessionOnServer(existingToken);
      if (check.status === "valid" && check.user) {
        const route = resolveDestination(check.user);
        if (route.allowed) {
          window.location.replace(route.url);
          return;
        }
        showLoginError(form, route.error);
      } else if (check.status === "invalid") {
        clearAuthSession();
      }
    }

    refreshIconsSafe();
  }

  // ==========================================================================
  // 4. PÁGINA DE CONTROL MAESTRO (control-maestro.html)
  // ==========================================================================
  async function initControlMaestroPage() {
    try {
      if (!isLocalFile()) {
        const token = readAuthToken();
        if (!token) {
          window.location.replace("login.html?next=control-maestro.html");
          return;
        }

        const check = await validateSessionOnServer(token);

        if (check.status === "invalid" || check.status === "missing") {
          clearAuthSession();
          window.location.replace("login.html?next=control-maestro.html");
          return;
        }

        if (check.status === "error") {
          showBlockingNotice(
            "No se pudo verificar la sesión",
            check.error || "Error consultando /api/auth.",
            [
              { label: "Reintentar", action: () => window.location.reload() },
              { label: "Ir al Login", href: "login.html?next=control-maestro.html" }
            ]
          );
          return;
        }

        if (!check.user || check.user.rol !== "superadmin_dev") {
          showBlockingNotice(
            "Acceso denegado — Rol insuficiente",
            `La cuenta ${check.user ? check.user.email : ""} no tiene rol superadmin_dev para usar Control Maestro.`,
            [
              { label: "Ir al Panel Administrador", href: "admin.html" },
              {
                label: "Cambiar de cuenta",
                action: () => {
                  clearAuthSession();
                  window.location.replace("login.html?next=control-maestro.html");
                }
              }
            ]
          );
          return;
        }

        setText("admin-user-email", check.user.email || "");
        setText("admin-user-role", check.user.rol || "superadmin_dev");
      }

      const lockScreen = $("global-lock-screen");
      if (lockScreen) lockScreen.classList.add("hidden");

      revealAppWrapper();
      refreshIconsSafe();
    } catch (err) {
      console.error("[COFTAH CONTROL] Error de inicialización:", err);
      showBlockingNotice(
        "Error cargando Control Maestro",
        err && err.message ? err.message : "Ocurrió un fallo inesperado al iniciar la vista.",
        [
          { label: "Reintentar", action: () => window.location.reload() },
          { label: "Ir al Login", href: "login.html?next=control-maestro.html" }
        ]
      );
    }
  }

  // ==========================================================================
  // 5. PARSEO DE EXCEL (10 COLUMNAS: TAB, COMA, PUNTO Y COMA O .XLSX)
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
    const fechaEmisionISO =
      CoftahCore.toISODate(emisionRaw) || new Date().toISOString().slice(0, 10);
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
      vencimiento: fechaVencimientoISO
        ? CoftahCore.formatDateDMY(fechaVencimientoISO)
        : "Permanente",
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
      throw new Error(
        "La librería XLSX no está cargada. Pegue las celdas directamente en el cuadro de texto."
      );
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
  // 6. VISTA PREVIA EN VIVO Y DATOS DE PRUEBA (10 COLUMNAS)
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
      formacion:
        "CERTIFICACION INTERNACIONAL EN CONTROL DE ENERGIAS PELIGROSAS (ANSI/ASSP Z244.1-20) (LOCK OUT TAG OUT)",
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

    if (textarea) textarea.value = sample;
    parsedRows = parseTextareaBatch(sample);
    activePreviewIndex = 0;
    refreshLivePreview();
    setText("batch-count-label", `${parsedRows.length} filas listas`);
    showBanner(
      "info",
      `Lote de prueba cargado (${parsedRows.length} registros con 10 columnas). Pulse procesar para guardar en Neon.`
    );
  }

  // ==========================================================================
  // 7. ENVÍO POR BLOQUES A POST /api/admin (NEON POSTGRESQL)
  // ==========================================================================
  async function processAndSaveBatch() {
    const textarea = $("excel-paste-input") || $("batch-input");
    if (textarea && textarea.value.trim()) {
      parsedRows = parseTextareaBatch(textarea.value);
    }

    if (parsedRows.length === 0) {
      showBanner(
        "error",
        "No hay filas válidas para procesar. Pegue su tabla de Excel (10 columnas) o cargue un archivo."
      );
      return;
    }

    if (parsedRows.length > 150) {
      showBanner(
        "info",
        `Lote grande detectado (${parsedRows.length} registros). Se guardará en Neon por bloques; para descargar PDF/ZIP se recomienda trabajar en tandas de hasta 150.`
      );
    }

    const token = readAuthToken();
    if (!token && !isLocalFile()) {
      window.location.replace("login.html?next=admin.html");
      return;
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

        const res = await fetchWithTimeout(
          "/api/admin",
          {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: JSON.stringify(payload)
          },
          25000
        );

        if (res.status === 401) {
          clearAuthSession();
          window.location.replace("login.html?next=admin.html");
          return;
        }

        if (!res.ok) {
          throw new Error(
            (res.data && res.data.error) || `Error guardando bloque (${res.status}).`
          );
        }

        totalNew += res.data.newPeopleCount || 0;
        totalUpdated += res.data.updatedPeopleCount || 0;
        totalCerts += res.data.insertedCerts || 0;
        if (res.data.hashByCedula) {
          Object.assign(mergedHashMap, res.data.hashByCedula);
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
  // 8. EXPORTACIONES, EDITOR DE FONDOS Y SELECTOR DE ESQUINA DEL QR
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
      showBanner(
        "success",
        `Archivo .ZIP generado con ${rows.length} credencial(es) individual(es).`
      );
    } catch (err) {
      showBanner("error", "Error generando el archivo .ZIP: " + (err.message || err));
    }
  }

  function bindQrCornerSelector() {
    if (!window.CoftahTemplates || typeof CoftahTemplates.setCertQrCorner !== "function") {
      return;
    }

    let select = $("qr-corner-select");
    if (!select) {
      const wrap = document.createElement("div");
      wrap.id = "qr-corner-selector-wrapper";
      wrap.className =
        "mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2";

      const label = document.createElement("label");
      label.htmlFor = "qr-corner-select";
      label.className = "text-xs font-semibold text-slate-700";
      label.textContent = "Esquina del código QR (Certificado horizontal):";

      select = document.createElement("select");
      select.id = "qr-corner-select";
      select.className =
        "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-sky-600 focus:outline-none";

      const corners = CoftahTemplates.QR_CORNERS || {
        "top-right": { label: "Superior derecha" },
        "top-left": { label: "Superior izquierda" },
        "bottom-right": { label: "Inferior derecha" },
        "bottom-left": { label: "Inferior izquierda" }
      };

      Object.entries(corners).forEach(([key, cfg]) => {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = cfg.label;
        select.appendChild(opt);
      });

      wrap.appendChild(label);
      wrap.appendChild(select);

      const certCanvas = $("certificate-preview-canvas");
      const roleSelect = $("bg-editor-role");
      if (certCanvas && certCanvas.parentElement) {
        certCanvas.parentElement.insertBefore(wrap, certCanvas);
      } else if (roleSelect && roleSelect.parentElement) {
        roleSelect.parentElement.appendChild(wrap);
      }
    }

    select.value = CoftahTemplates.getCertQrCorner();
    select.addEventListener("change", () => {
      CoftahTemplates.setCertQrCorner(select.value);
      refreshLivePreview();
      const labelTxt = select.options[select.selectedIndex]?.textContent || select.value;
      showBanner("info", `Posición del código QR actualizada a: ${labelTxt}.`);
    });
  }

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
        if (window.CoftahTemplates && typeof CoftahTemplates.setCustomBackground === "function") {
          await CoftahTemplates.setCustomBackground(getRole(), docType, ev.target.result);
        }
        refreshLivePreview();
        showBanner(
          "success",
          `Fondo actualizado para ${getRole()} (${docType === "cert" ? "Certificado" : "Credencial"}).`
        );
      };
      reader.readAsDataURL(fileInput.files[0]);
    }

    if (roleSelect) roleSelect.addEventListener("change", refreshLivePreview);
    if (certInput) certInput.addEventListener("change", () => readAndApply(certInput, "cert"));
    if (credInput) credInput.addEventListener("change", () => readAndApply(credInput, "cred"));
    if (certClear) {
      certClear.addEventListener("click", () => {
        if (window.CoftahTemplates && typeof CoftahTemplates.clearCustomBackground === "function") {
          CoftahTemplates.clearCustomBackground(getRole(), "cert");
        }
        refreshLivePreview();
      });
    }
    if (credClear) {
      credClear.addEventListener("click", () => {
        if (window.CoftahTemplates && typeof CoftahTemplates.clearCustomBackground === "function") {
          CoftahTemplates.clearCustomBackground(getRole(), "cred");
        }
        refreshLivePreview();
      });
    }
    if (overlayToggle) {
      if (window.CoftahTemplates && typeof CoftahTemplates.getCleanOverlayMode === "function") {
        overlayToggle.checked = CoftahTemplates.getCleanOverlayMode();
      }
      overlayToggle.addEventListener("change", () => {
        if (window.CoftahTemplates && typeof CoftahTemplates.setCleanOverlayMode === "function") {
          CoftahTemplates.setCleanOverlayMode(overlayToggle.checked);
        }
        refreshLivePreview();
      });
    }
  }

  // ==========================================================================
  // 9. PÁGINA DEL PANEL ADMINISTRADOR (admin.html)
  // ==========================================================================
  async function initAdminPage() {
    try {
      const status = await checkSystemStatusSafe();
      if (!status.online) {
        hideAuthLoadingOverlays();
        return;
      }

      if (!isLocalFile()) {
        const token = readAuthToken();
        if (!token) {
          window.location.replace("login.html?next=admin.html");
          return;
        }

        const check = await validateSessionOnServer(token);

        if (check.status === "invalid" || check.status === "missing") {
          clearAuthSession();
          window.location.replace("login.html?next=admin.html");
          return;
        }

        if (check.status === "error") {
          showBlockingNotice(
            "No se pudo verificar la sesión",
            check.error || "Error consultando /api/auth.",
            [
              { label: "Reintentar", action: () => window.location.reload() },
              { label: "Ir al Login", href: "login.html?next=admin.html" }
            ]
          );
          return;
        }

        setText("admin-user-email", check.user.email || "");
        setText("admin-user-role", check.user.rol || "admin");
      }

      revealAppWrapper();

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
          clearAuthSession();
          if (window.CoftahCore && typeof CoftahCore.signOut === "function") {
            try {
              await CoftahCore.signOut();
            } catch (_) {}
          }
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
            showBanner(
              "info",
              `Archivo "${file.name}" leído: ${parsedRows.length} registros listos para guardar.`
            );
          } catch (err) {
            showBanner("error", err.message || "No se pudo leer el archivo Excel.");
          }
        });
      }

      bindBackgroundEditor();
      bindQrCornerSelector();
      refreshLivePreview();
      refreshIconsSafe();
    } catch (err) {
      console.error("[COFTAH ADMIN] Error de inicialización:", err);
      showBlockingNotice(
        "Error cargando el Panel Administrador",
        err && err.message ? err.message : "Ocurrió un fallo inesperado al iniciar la vista.",
        [
          { label: "Reintentar", action: () => window.location.reload() },
          { label: "Ir al Login", href: "login.html?next=admin.html" }
        ]
      );
    }
  }

  // ==========================================================================
  // 10. ARRANQUE ÚNICO POR PÁGINA
  // ==========================================================================
  window.addEventListener("DOMContentLoaded", () => {
    const page = detectCurrentPage();
    if (page === "login") {
      initLoginPage();
    } else if (page === "control") {
      initControlMaestroPage();
    } else if (page === "admin") {
      initAdminPage();
    }
  });
})(window, document);
