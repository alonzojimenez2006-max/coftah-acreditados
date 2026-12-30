/**
 * ============================================================================
 * COFTAH ACREDITADOS - LOGIN, PANEL ADMINISTRADOR Y CONTROL MAESTRO ROOT
 * Archivo: main-admin.js
 * Páginas gestionadas:
 *   - login.html           -> Autenticación y redirección por rol / ?next=
 *   - admin.html           -> Carga masiva Excel (16 cols), vista previa limpia
 *                             horizontal (1100x850) y credencial (420x660),
 *                             selector de esquina QR, fondos y exportación PDF/ZIP
 *   - control-maestro.html -> Puerta integrada superadmin_dev y Kill Switch
 * Requiere: coftah-core.js (y motor-plantillas.js + XLSX en admin.html)
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const CHUNK_SIZE = 200;
  const RECOMMENDED_EXPORT_LIMIT = 150;
  const TOKEN_KEYS = ["coftah_auth_token", "coftah_token"];
  const USER_KEYS = ["coftah_auth_user", "coftah_user"];

  let parsedRows = [];
  let savedRows = [];
  let activePreviewIndex = 0;
  let pasteDebounceTimer = null;

  let currentControlState = {
    estado: "ONLINE",
    titulo_bloqueo: "Plataforma Temporalmente Suspendida",
    codigo_error: "SYS_DEV_LOCK_503",
    mensaje_bloqueo: "",
    actualizado_en: ""
  };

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

  function getPasteTextarea() {
    return $("excel-paste-area") || $("excel-paste-input") || $("batch-input");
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
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      try {
        window.lucide.createIcons();
        return;
      } catch (_) {}
    }
    if (window.CoftahCore && typeof CoftahCore.refreshIcons === "function") {
      CoftahCore.refreshIcons();
    }
  }

  function hideAuthLoadingOverlays() {
    const knownIds = [
      "auth-guard-screen",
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
        el.classList.add("hidden");
        el.style.display = "none";
      }
    });
  }

  function revealAppWrapper() {
    hideAuthLoadingOverlays();

    [
      "app-wrapper",
      "admin-wrapper",
      "admin-app",
      "admin-main",
      "admin-content",
      "control-wrapper",
      "control-app",
      "control-main",
      "control-content"
    ].forEach((id) => {
      const el = $(id);
      if (el) {
        el.classList.remove("hidden");
        if (el.style.display === "none") el.style.display = "";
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
    const box = $("batch-status-msg") || $("admin-feedback-box") || $("upload-status-box");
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
    const wrap = $("batch-progress-wrapper") || $("upload-progress-wrapper") || $("progress-container");
    const bar = $("batch-progress-bar") || $("upload-progress-bar") || $("progress-bar");
    const text = $("batch-progress-text") || $("upload-progress-text") || $("progress-text");
    const pctEl = $("batch-progress-percent");

    if (wrap) wrap.classList.remove("hidden");
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (bar) bar.style.width = `${clamped}%`;
    if (text) text.textContent = label || `${clamped}%`;
    if (pctEl) pctEl.textContent = `${clamped}%`;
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
  // 4. CONTROL MAESTRO DEL DESARROLLADOR (control-maestro.html)
  // ==========================================================================
  function showDevError(message) {
    const box = $("dev-error-box");
    const txt = $("dev-error-text");
    if (txt) txt.textContent = message;
    if (box) box.classList.remove("hidden");
  }

  function clearDevError() {
    const box = $("dev-error-box");
    if (box) box.classList.add("hidden");
  }

  function showDevFeedback(type, message) {
    const box = $("dev-feedback-box");
    const txt = $("dev-feedback-text");
    if (!box) {
      if (type === "error") console.error("[COFTAH CONTROL]", message);
      return;
    }

    if (txt) {
      txt.textContent = message;
    } else {
      box.textContent = message;
    }

    box.classList.remove(
      "hidden",
      "bg-emerald-50",
      "text-emerald-800",
      "border-emerald-200",
      "bg-red-50",
      "text-red-700",
      "border-red-200",
      "bg-amber-50",
      "text-amber-900",
      "border-amber-200"
    );

    if (type === "success") {
      box.classList.add("bg-emerald-50", "text-emerald-800", "border-emerald-200");
    } else if (type === "error") {
      box.classList.add("bg-red-50", "text-red-700", "border-red-200");
    } else {
      box.classList.add("bg-amber-50", "text-amber-900", "border-amber-200");
    }
  }

  function formatTimestampES(rawDate) {
    if (!rawDate) return "—";
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) return String(rawDate);
    try {
      return d.toLocaleString("es-VE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    } catch (_) {
      return d.toLocaleString();
    }
  }

  function applySystemStatusToUi(cfg, populateInputs = true) {
    const safeCfg = cfg && typeof cfg === "object" ? cfg : {};
    const estado = String(safeCfg.estado || "ONLINE").toUpperCase();
    const isOnline = estado === "ONLINE";

    currentControlState = {
      estado,
      titulo_bloqueo: safeCfg.titulo_bloqueo || currentControlState.titulo_bloqueo,
      codigo_error: safeCfg.codigo_error || currentControlState.codigo_error,
      mensaje_bloqueo: safeCfg.mensaje_bloqueo || currentControlState.mensaje_bloqueo,
      actualizado_en: safeCfg.actualizado_en || currentControlState.actualizado_en
    };

    const pill = $("system-status-pill");
    if (pill) {
      pill.className = isOnline
        ? "ml-1 px-2.5 py-0.5 text-[10px] font-bold rounded-full bg-emerald-100 text-emerald-700 flex items-center gap-1"
        : "ml-1 px-2.5 py-0.5 text-[10px] font-bold rounded-full bg-red-100 text-red-700 flex items-center gap-1";
      pill.innerHTML = isOnline
        ? '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ONLINE'
        : '<span class="w-2 h-2 rounded-full bg-red-500"></span> OFFLINE';
    }

    const badge = $("dev-lock-badge");
    if (badge) {
      badge.className = isOnline
        ? "self-start sm:self-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 shrink-0"
        : "self-start sm:self-center px-3 py-1 rounded-full text-xs font-bold bg-red-500/20 text-red-300 border border-red-400/40 shrink-0";
      badge.textContent = isOnline ? "ONLINE — ACTIVO" : "OFFLINE — APAGADO";
    }

    setText("dev-last-updated", `Última actualización: ${formatTimestampES(safeCfg.actualizado_en)}`);

    if (populateInputs) {
      const titleInput = $("dev-custom-title");
      const codeInput = $("dev-custom-code");
      const msgInput = $("dev-custom-msg");
      if (titleInput && safeCfg.titulo_bloqueo) titleInput.value = safeCfg.titulo_bloqueo;
      if (codeInput && safeCfg.codigo_error) codeInput.value = safeCfg.codigo_error;
      if (msgInput && safeCfg.mensaje_bloqueo) msgInput.value = safeCfg.mensaje_bloqueo;
    }
  }

  function applyStatusErrorToUi() {
    const pill = $("system-status-pill");
    if (pill) {
      pill.className =
        "ml-1 px-2.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-100 text-amber-800 flex items-center gap-1";
      pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500"></span> SIN RESPUESTA';
    }
    const badge = $("dev-lock-badge");
    if (badge) {
      badge.className =
        "self-start sm:self-center px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-400/40 shrink-0";
      badge.textContent = "ERROR DE CONEXIÓN";
    }
  }

  async function loadControlStatusFromServer(populateInputs = true) {
    try {
      const res = await fetchWithTimeout(
        "/api/status",
        { method: "GET", cache: "no-store" },
        10000
      );
      const data = res.data || {};
      const cfg = data.config && typeof data.config === "object" ? data.config : data;

      if (cfg && (cfg.estado || cfg.codigo_error || cfg.titulo_bloqueo)) {
        applySystemStatusToUi(cfg, populateInputs);
        return cfg;
      }

      if (!res.ok) {
        applyStatusErrorToUi();
        return null;
      }

      applySystemStatusToUi(cfg, populateInputs);
      return cfg;
    } catch (_) {
      applyStatusErrorToUi();
      return null;
    }
  }

  function lockDevPanel() {
    const gate = $("dev-auth-gate");
    const panel = $("dev-controls-panel");
    const logoutBtn = $("btn-dev-logout");
    if (gate) gate.classList.remove("hidden");
    if (panel) panel.classList.add("hidden");
    if (logoutBtn) logoutBtn.classList.add("hidden");
    refreshIconsSafe();
  }

  function unlockDevPanel(user) {
    clearDevError();
    const gate = $("dev-auth-gate");
    const panel = $("dev-controls-panel");
    const logoutBtn = $("btn-dev-logout");
    if (gate) gate.classList.add("hidden");
    if (panel) panel.classList.remove("hidden");
    if (logoutBtn) logoutBtn.classList.remove("hidden");
    setText("dev-user-email", (user && user.email) || "superadmin_dev");
    refreshIconsSafe();
  }

  function setControlButtonsDisabled(disabled) {
    ["btn-power-on", "btn-power-off", "btn-save-lock-texts"].forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = disabled;
    });
  }

  async function sendControlUpdate(targetState, successLabel) {
    const token = readAuthToken();
    if (!token && !isLocalFile()) {
      lockDevPanel();
      showDevError("Su sesión ha expirado. Inicie sesión nuevamente con su cuenta superadmin_dev.");
      return;
    }

    const titleEl = $("dev-custom-title");
    const codeEl = $("dev-custom-code");
    const msgEl = $("dev-custom-msg");

    const payload = {
      estado: targetState,
      titulo_bloqueo:
        (titleEl && titleEl.value.trim()) || "Plataforma Temporalmente Suspendida",
      codigo_error: (codeEl && codeEl.value.trim()) || "SYS_DEV_LOCK_503",
      mensaje_bloqueo: (msgEl && msgEl.value.trim()) || ""
    };

    setControlButtonsDisabled(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      let res = await fetchWithTimeout(
        "/api/control",
        { method: "POST", headers, body: JSON.stringify(payload) },
        12000
      );

      if (res.status === 405) {
        res = await fetchWithTimeout(
          "/api/control",
          { method: "PUT", headers, body: JSON.stringify(payload) },
          12000
        );
      }

      if (res.status === 405) {
        res = await fetchWithTimeout(
          "/api/control",
          { method: "PATCH", headers, body: JSON.stringify(payload) },
          12000
        );
      }

      if (res.status === 401) {
        clearAuthSession();
        lockDevPanel();
        showDevError(
          (res.data && res.data.error) ||
            "Sesión no válida o expirada. Inicie sesión nuevamente."
        );
        return;
      }

      if (!res.ok) {
        showDevFeedback(
          "error",
          (res.data && res.data.error) ||
            `No se pudo actualizar el estado del sistema (HTTP ${res.status}).`
        );
        return;
      }

      const returnedCfg =
        res.data && res.data.config && typeof res.data.config === "object"
          ? res.data.config
          : res.data && res.data.estado
          ? res.data
          : { ...payload, actualizado_en: new Date().toISOString() };

      applySystemStatusToUi(returnedCfg, true);
      showDevFeedback("success", successLabel);
    } catch (err) {
      showDevFeedback("error", err.message || "Error de conexión al guardar en /api/control.");
    } finally {
      setControlButtonsDisabled(false);
    }
  }

  async function initControlMaestroPage() {
    revealAppWrapper();

    const toggleBtn = $("toggle-dev-password");
    const passInput = $("dev-password");
    if (toggleBtn && passInput) {
      toggleBtn.addEventListener("click", () => {
        const showing = passInput.type === "text";
        passInput.type = showing ? "password" : "text";
        toggleBtn.innerHTML = showing
          ? '<i data-lucide="eye" class="w-4 h-4"></i>'
          : '<i data-lucide="eye-off" class="w-4 h-4"></i>';
        refreshIconsSafe();
      });
    }

    const devForm = $("dev-login-form");
    const emailInput = $("dev-email");
    const submitBtn = $("btn-dev-login");
    const submitLabel = $("dev-login-text");

    if (devForm) {
      devForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearDevError();

        const email = emailInput ? emailInput.value.trim() : "";
        const password = passInput ? passInput.value : "";

        if (!email || !password) {
          showDevError("Ingrese su correo de desarrollador y la clave maestra.");
          return;
        }

        if (submitBtn) submitBtn.disabled = true;
        if (submitLabel) submitLabel.textContent = "Verificando acceso Root...";

        try {
          const res = await fetchWithTimeout(
            "/api/auth",
            { method: "POST", body: JSON.stringify({ email, password }) },
            12000
          );

          if (!res.ok) {
            showDevError(
              (res.data && res.data.error) || "Correo o clave maestra incorrectos."
            );
            return;
          }

          if (!res.data || !res.data.token || !res.data.user) {
            showDevError("Respuesta inesperada del servidor al autenticar.");
            return;
          }

          if (res.data.user.rol !== "superadmin_dev") {
            showDevError(
              `Acceso denegado: la cuenta ${res.data.user.email} tiene rol "${res.data.user.rol}" y se requiere "superadmin_dev".`
            );
            return;
          }

          saveAuthSession(res.data.token, res.data.user);
          if (passInput) passInput.value = "";
          unlockDevPanel(res.data.user);
          await loadControlStatusFromServer(true);
        } catch (err) {
          showDevError(err.message || "Error conectando con /api/auth.");
        } finally {
          if (submitBtn) submitBtn.disabled = false;
          if (submitLabel) submitLabel.textContent = "Desbloquear Consola Maestra";
        }
      });
    }

    const logoutBtn = $("btn-dev-logout");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        clearAuthSession();
        if (window.CoftahCore && typeof CoftahCore.signOut === "function") {
          try {
            await CoftahCore.signOut();
          } catch (_) {}
        }
        if (passInput) passInput.value = "";
        clearDevError();
        lockDevPanel();
      });
    }

    const btnOn = $("btn-power-on");
    const btnOff = $("btn-power-off");
    const btnSave = $("btn-save-lock-texts");

    if (btnOn) {
      btnOn.addEventListener("click", () => {
        sendControlUpdate(
          "ONLINE",
          "Plataforma ENCENDIDA. El acceso público, QR y panel admin están operativos."
        );
      });
    }

    if (btnOff) {
      btnOff.addEventListener("click", () => {
        const confirmed = window.confirm(
          "¿Seguro que desea APAGAR la plataforma ahora? Se bloqueará el portal público, los expedientes QR y el panel administrador."
        );
        if (!confirmed) return;
        sendControlUpdate(
          "OFFLINE",
          "Plataforma APAGADA. Todos los módulos públicos y administrativos muestran pantalla de bloqueo."
        );
      });
    }

    if (btnSave) {
      btnSave.addEventListener("click", () => {
        sendControlUpdate(
          currentControlState.estado || "ONLINE",
          "Textos y código de bloqueo guardados correctamente."
        );
      });
    }

    loadControlStatusFromServer(true);

    if (!isLocalFile()) {
      const token = readAuthToken();
      if (token) {
        const check = await validateSessionOnServer(token);
        if (check.status === "valid" && check.user) {
          if (check.user.rol === "superadmin_dev") {
            unlockDevPanel(check.user);
            refreshIconsSafe();
            return;
          }
          lockDevPanel();
          showDevError(
            `Sesión activa actual (${check.user.email}) es de rol "${check.user.rol}". Ingrese su cuenta superadmin_dev para desbloquear esta consola.`
          );
          return;
        }
        if (check.status === "invalid") {
          clearAuthSession();
        } else if (check.status === "error") {
          showDevError(check.error || "No se pudo validar la sesión previa.");
        }
      }
    }

    lockDevPanel();
    refreshIconsSafe();
  }

  // ==========================================================================
  // 5. PARSEO DE EXCEL (16 COLUMNAS: TAB, COMA, PUNTO Y COMA O .XLSX)
  // ==========================================================================
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toIsoDateSafe(rawVal) {
    if (rawVal === undefined || rawVal === null || rawVal === "") return "";

    if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
      // SheetJS cellDates suele crear fechas en UTC cercano a medianoche
      const d = new Date(rawVal.getTime() + 12 * 3600 * 1000);
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }

    if (typeof rawVal === "number" && rawVal > 20000 && rawVal < 80000) {
      const utcMs = Math.round((rawVal - 25569) * 86400 * 1000);
      const d = new Date(utcMs + 12 * 3600 * 1000);
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }

    const str = String(rawVal).trim();
    if (!str || /^permanente$/i.test(str) || str === "-" || str === "—") return "";

    const iso = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) return `${iso[1]}-${pad2(iso[2])}-${pad2(iso[3])}`;

    const lat = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (lat) return `${lat[3]}-${pad2(lat[2])}-${pad2(lat[1])}`;

    if (window.CoftahCore && typeof CoftahCore.toISODate === "function") {
      return CoftahCore.toISODate(str) || "";
    }
    return "";
  }

  function isoToDmy(isoStr, fallback = "") {
    if (!isoStr) return fallback;
    const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return fallback;
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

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

  function getForcedProfileMode() {
    const sel = $("admin-template-mode");
    const val = sel ? String(sel.value || "AUTO").trim() : "AUTO";
    return val && val !== "AUTO" ? val : "";
  }

  function mapRawColumnsToRow(cols, idx) {
    const rawAt = (i) => (cols[i] !== undefined && cols[i] !== null ? cols[i] : "");
    const get = (i) => String(rawAt(i)).trim();

    const cedulaRaw = get(0);
    const nombre = get(1);
    if (!cedulaRaw || !nombre) return null;

    const forcedProfile = getForcedProfileMode();
    const cedula = CoftahCore.normalizeCedula(cedulaRaw);
    const perfil = forcedProfile || get(2) || "Operador";
    const formacion = get(3) || "Formación Integral COFTAH";
    const horas = Math.max(1, parseInt(get(4) || "8", 10) || 8);

    const todayISO = new Date().toISOString().slice(0, 10);
    const fechaEmisionISO = toIsoDateSafe(rawAt(5)) || todayISO;
    const fechaVencimientoISO = toIsoDateSafe(rawAt(6)) || "";

    const codigo = get(7) || CoftahCore.generateCertificateCode(idx);
    const codigoCredencial = get(8) || "";
    const ubicacion = get(9) || "";

    const fechaInicioISO = toIsoDateSafe(rawAt(10)) || fechaEmisionISO;
    const fechaCulminacionISO = toIsoDateSafe(rawAt(11)) || fechaEmisionISO;
    const codigoCurso = get(12) || "";
    const numeroLibro = get(13) || "";
    const numeroFolio = get(14) || "";
    const facilitador = get(15) || "";

    return {
      cedula,
      nombre,
      perfil,
      formacion,
      horas,
      emision: isoToDmy(fechaEmisionISO),
      vencimiento: fechaVencimientoISO ? isoToDmy(fechaVencimientoISO) : "Permanente",
      fecha_emision_iso: fechaEmisionISO,
      fecha_vencimiento_iso: fechaVencimientoISO,
      codigo,
      codigo_credencial: codigoCredencial,
      ubicacion,
      fecha_inicio: isoToDmy(fechaInicioISO),
      fecha_culminacion: isoToDmy(fechaCulminacionISO),
      fecha_inicio_iso: fechaInicioISO,
      fecha_culminacion_iso: fechaCulminacionISO,
      codigo_curso: codigoCurso,
      numero_libro: numeroLibro,
      numero_folio: numeroFolio,
      facilitador,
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
  // 6. VISTA PREVIA EN VIVO Y DATOS DE PRUEBA (16 COLUMNAS)
  // ==========================================================================
  function getActivePreviewProfile() {
    const prevSel = $("preview-template-select");
    const bgSel = $("bg-editor-role");
    return (prevSel && prevSel.value) || (bgSel && bgSel.value) || "";
  }

  function getSamplePreviewRow() {
    const source = savedRows.length > 0 ? savedRows : parsedRows;
    const selectedProfile = getActivePreviewProfile();

    if (source.length > 0) {
      const baseRow = source[Math.min(activePreviewIndex, source.length - 1)];
      if (selectedProfile && baseRow.perfil.toLowerCase() !== selectedProfile.toLowerCase()) {
        const matchByRole = source.find(
          (r) => String(r.perfil || "").toLowerCase() === selectedProfile.toLowerCase()
        );
        return matchByRole || { ...baseRow, perfil: selectedProfile };
      }
      return baseRow;
    }

    return {
      cedula: "V-16251498",
      nombre: "Robert Martínez",
      perfil: selectedProfile || "Operador",
      formacion:
        "CERTIFICACION INTERNACIONAL EN CONTROL DE ENERGIAS PELIGROSAS (ANSI/ASSP Z244.1-20) (LOCK OUT TAG OUT)",
      horas: 8,
      emision: "17/11/2026",
      vencimiento: "17/11/2027",
      fecha_emision_iso: "2026-11-17",
      fecha_vencimiento_iso: "2027-11-17",
      codigo: "CERT/50932-SEG-AC-013",
      codigo_credencial: "CRED-2026-00145",
      ubicacion: "Anaco, edo. Anzoátegui - Venezuela",
      fecha_inicio: "17/12/2026",
      fecha_culminacion: "17/12/2026",
      fecha_inicio_iso: "2026-12-17",
      fecha_culminacion_iso: "2026-12-17",
      codigo_curso: "SEG-AC-013",
      numero_libro: "23",
      numero_folio: "091",
      facilitador: "Rafael Marín.",
      hash: "COF-DEMO2026-RM"
    };
  }

  function refreshLivePreview() {
    if (window.CoftahTemplates && typeof CoftahTemplates.drawLivePreviews === "function") {
      CoftahTemplates.drawLivePreviews(getSamplePreviewRow());
    }
  }

  function loadTestBatch() {
    const textarea = getPasteTextarea();
    const sample = [
      "CEDULA\tNOMBRE\tPERFIL\tFORMACION\tHORAS\tEMISION\tVENCIMIENTO\tCOD_CERTIFICADO\tCOD_CREDENCIAL\tUBICACION\tFECHA_INICIO\tFECHA_CULMINACION\tCODIGO_CURSO\tLIBRO_NO\tFOLIO_NO\tFACILITADOR",
      "V-16251498\tRobert Martínez\tOperador\tCERTIFICACION INTERNACIONAL EN CONTROL DE ENERGIAS PELIGROSAS (ANSI/ASSP Z244.1-20) (LOCK OUT TAG OUT)\t8\t17/11/2026\t17/11/2027\tCERT/50932-SEG-AC-013\tCRED-2026-00145\tAnaco, edo. Anzoátegui - Venezuela\t17/12/2026\t17/12/2026\tSEG-AC-013\t23\t091\tRafael Marín.",
      "V-18452910\tCarlos Eduardo Méndez\tOperador\tSEGURIDAD EN ESPACIOS CONFINADOS\t16\t20/11/2026\t20/11/2027\tCERT/50933-SEG-AC-014\tCRED-2026-00146\tMaturín, edo. Monagas - Venezuela\t19/11/2026\t20/11/2026\tSEG-AC-014\t23\t092\tRafael Marín.",
      "V-20112233\tMaría Fernanda Gómez\tSupervisor\tSUPERVISOR DE SEGURIDAD INDUSTRIAL H2S\t24\t22/11/2026\t22/11/2027\tCERT/50934-H2S-SP-008\tCRED-2026-00147\tMaturín, edo. Monagas - Venezuela\t20/11/2026\t22/11/2026\tH2S-SP-008\t24\t015\tCarlos Salazar.",
      "V-15998877\tJosé Gregorio Rivas\tEspecialista H2S\tMANEJO DEFENSIVO Y SEGURIDAD VIAL\t12\t25/11/2026\t25/11/2027\tCERT/50935-VIA-OP-021\tCRED-2026-00148\tEl Tigre, edo. Anzoátegui - Venezuela\t24/11/2026\t25/11/2026\tVIA-OP-021\t24\t016\tLuis Quijada."
    ].join("\n");

    if (textarea) textarea.value = sample;
    parsedRows = parseTextareaBatch(sample);
    savedRows = [];
    activePreviewIndex = 0;
    refreshLivePreview();
    setText("batch-count-label", `${parsedRows.length} filas listas`);
    showBanner(
      "info",
      `Lote de prueba cargado (${parsedRows.length} registros con 16 columnas). Pulse "Procesar Tabla y Guardar en Nube" para registrar en Neon.`
    );
  }

  // ==========================================================================
  // 7. ENVÍO POR BLOQUES A POST /api/admin (NEON POSTGRESQL)
  // ==========================================================================
  async function processAndSaveBatch() {
    const textarea = getPasteTextarea();
    if (textarea && textarea.value.trim()) {
      parsedRows = parseTextareaBatch(textarea.value);
    }

    if (parsedRows.length === 0) {
      showBanner(
        "error",
        "No hay filas válidas para procesar. Pegue su tabla de Excel (16 columnas) o cargue un archivo."
      );
      return;
    }

    if (parsedRows.length > RECOMMENDED_EXPORT_LIMIT) {
      showBanner(
        "info",
        `Lote grande detectado (${parsedRows.length} registros). Se guardará en Neon por bloques; para descargar PDF/ZIP se recomienda trabajar en tandas de hasta ${RECOMMENDED_EXPORT_LIMIT}.`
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
            ubicacion: r.ubicacion,
            fecha_inicio_iso: r.fecha_inicio_iso,
            fecha_culminacion_iso: r.fecha_culminacion_iso,
            codigo_curso: r.codigo_curso,
            numero_libro: r.numero_libro,
            numero_folio: r.numero_folio,
            facilitador: r.facilitador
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
  function getExportableRows() {
    if (savedRows.length > 0) return savedRows;
    const textarea = getPasteTextarea();
    if (textarea && textarea.value.trim()) {
      parsedRows = parseTextareaBatch(textarea.value);
    }
    return parsedRows;
  }

  function setExportButtonsDisabled(disabled) {
    ["btn-download-pdf", "btn-export-pdf", "btn-download-zip", "btn-export-zip"].forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = disabled;
    });
  }

  async function handleExportPDF() {
    const rows = getExportableRows();
    if (rows.length === 0) {
      showBanner("error", "Primero cargue o pegue un lote (y guárdelo en Neon para QR reales) antes de exportar el PDF.");
      return;
    }
    if (rows.length > RECOMMENDED_EXPORT_LIMIT) {
      const ok = window.confirm(
        `Este lote tiene ${rows.length} certificados. Para evitar que el navegador se quede sin memoria se recomiendan tandas de hasta ${RECOMMENDED_EXPORT_LIMIT}. ¿Desea continuar igualmente?`
      );
      if (!ok) return;
    }

    setExportButtonsDisabled(true);
    try {
      updateProgress(0, "Generando PDF horizontal consolidado...");
      await CoftahTemplates.exportConsolidatedCertificatesPDF(rows, (done, total) => {
        updateProgress((done / total) * 100, `Exportando certificado ${done} de ${total}...`);
      });
      const unsavedNote =
        savedRows.length === 0
          ? " (Aviso: aún no se ha guardado en Neon; los QR son de vista previa)."
          : "";
      showBanner(
        "success",
        `PDF consolidado generado con ${rows.length} certificado(s).${unsavedNote}`
      );
    } catch (err) {
      showBanner("error", "Error generando el PDF consolidado: " + (err.message || err));
    } finally {
      setExportButtonsDisabled(false);
    }
  }

  async function handleExportZIP() {
    const rows = getExportableRows();
    if (rows.length === 0) {
      showBanner("error", "Primero cargue o pegue un lote (y guárdelo en Neon para QR reales) antes de exportar el ZIP.");
      return;
    }
    if (rows.length > RECOMMENDED_EXPORT_LIMIT) {
      const ok = window.confirm(
        `Este lote tiene ${rows.length} credenciales. Para evitar alto consumo de RAM se recomiendan tandas de hasta ${RECOMMENDED_EXPORT_LIMIT}. ¿Desea continuar igualmente?`
      );
      if (!ok) return;
    }

    setExportButtonsDisabled(true);
    try {
      updateProgress(0, "Generando credenciales individuales (.ZIP)...");
      await CoftahTemplates.exportIndividualCredentialsZIP(rows, (done, total) => {
        updateProgress((done / total) * 100, `Empaquetando credencial ${done} de ${total}...`);
      });
      const unsavedNote =
        savedRows.length === 0
          ? " (Aviso: aún no se ha guardado en Neon; los QR son de vista previa)."
          : "";
      showBanner(
        "success",
        `Archivo .ZIP generado con ${rows.length} credencial(es) individual(es).${unsavedNote}`
      );
    } catch (err) {
      showBanner("error", "Error generando el archivo .ZIP: " + (err.message || err));
    } finally {
      setExportButtonsDisabled(false);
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

      const cornerOptions = [
        ["bottom-right", "Inferior derecha (Recomendada)"],
        ["top-right", "Superior derecha"],
        ["top-left", "Superior izquierda"],
        ["bottom-left", "Inferior izquierda"]
      ];

      cornerOptions.forEach(([key, labelText]) => {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = labelText;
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

  function updateBackgroundStatusLabels(role) {
    if (!window.CoftahTemplates || typeof CoftahTemplates.hasCustomBackground !== "function") return;
    const hasCert = CoftahTemplates.hasCustomBackground(role, "cert");
    const hasCred = CoftahTemplates.hasCustomBackground(role, "cred");

    setText(
      "bg-cert-status",
      hasCert
        ? `Fondo personalizado activo para ${role}.`
        : "Sin fondo cargado (lienzo blanco limpio)."
    );
    setText(
      "bg-cred-status",
      hasCred
        ? `Fondo personalizado activo para ${role}.`
        : "Sin fondo cargado (lienzo blanco limpio)."
    );
  }

  function bindBackgroundEditor() {
    const roleSelect = $("bg-editor-role");
    const previewSelect = $("preview-template-select");
    const certInput = $("bg-cert-input") || $("bg-upload-cert");
    const credInput = $("bg-cred-input") || $("bg-upload-cred");
    const certClear = $("btn-clear-bg-cert") || $("bg-clear-cert");
    const credClear = $("btn-clear-bg-cred") || $("bg-clear-cred");
    const overlayToggle = $("bg-clean-overlay-toggle");

    const getRole = () => (roleSelect ? roleSelect.value : "Operador");

    function syncRoleSelectors(newRole) {
      if (roleSelect && roleSelect.value !== newRole) roleSelect.value = newRole;
      if (previewSelect && previewSelect.value !== newRole) previewSelect.value = newRole;
      updateBackgroundStatusLabels(newRole);
      refreshLivePreview();
    }

    function readAndApply(fileInput, docType) {
      if (!fileInput || !fileInput.files || !fileInput.files[0]) return;
      const role = getRole();
      const reader = new FileReader();
      reader.onload = async (ev) => {
        if (window.CoftahTemplates && typeof CoftahTemplates.setCustomBackground === "function") {
          const ok = await CoftahTemplates.setCustomBackground(role, docType, ev.target.result);
          if (!ok) {
            showBanner("error", "No se pudo cargar la imagen seleccionada. Use PNG o JPG válido.");
            return;
          }
        }
        updateBackgroundStatusLabels(role);
        setText(
          "bg-editor-status",
          `Fondo guardado para ${role} (${docType === "cert" ? "Certificado" : "Credencial"}).`
        );
        refreshLivePreview();
      };
      reader.readAsDataURL(fileInput.files[0]);
    }

    if (roleSelect) {
      roleSelect.addEventListener("change", () => syncRoleSelectors(roleSelect.value));
    }
    if (previewSelect) {
      previewSelect.addEventListener("change", () => syncRoleSelectors(previewSelect.value));
    }
    if (certInput) certInput.addEventListener("change", () => readAndApply(certInput, "cert"));
    if (credInput) credInput.addEventListener("change", () => readAndApply(credInput, "cred"));

    if (certClear) {
      certClear.addEventListener("click", () => {
        const role = getRole();
        if (window.CoftahTemplates && typeof CoftahTemplates.clearCustomBackground === "function") {
          CoftahTemplates.clearCustomBackground(role, "cert");
        }
        if (certInput) certInput.value = "";
        updateBackgroundStatusLabels(role);
        setText("bg-editor-status", `Fondo de certificado restaurado a blanco para ${role}.`);
        refreshLivePreview();
      });
    }

    if (credClear) {
      credClear.addEventListener("click", () => {
        const role = getRole();
        if (window.CoftahTemplates && typeof CoftahTemplates.clearCustomBackground === "function") {
          CoftahTemplates.clearCustomBackground(role, "cred");
        }
        if (credInput) credInput.value = "";
        updateBackgroundStatusLabels(role);
        setText("bg-editor-status", `Fondo de credencial restaurado a blanco para ${role}.`);
        refreshLivePreview();
      });
    }

    if (overlayToggle) {
      overlayToggle.checked = true;
    }

    updateBackgroundStatusLabels(getRole());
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

      const btnLoadTest = $("btn-load-sample") || $("btn-load-test-batch");
      const btnProcess = $("btn-process-batch");
      const btnPdf = $("btn-download-pdf") || $("btn-export-pdf");
      const btnZip = $("btn-download-zip") || $("btn-export-zip");
      const btnLogout = $("btn-logout");
      const fileInput = $("excel-file-input");
      const textarea = getPasteTextarea();
      const modeSelect = $("admin-template-mode");

      if (btnLoadTest) btnLoadTest.addEventListener("click", loadTestBatch);
      if (btnProcess) btnProcess.addEventListener("click", processAndSaveBatch);
      if (btnPdf) btnPdf.addEventListener("click", handleExportPDF);
      if (btnZip) btnZip.addEventListener("click", handleExportZIP);

      if (textarea) {
        textarea.addEventListener("input", () => {
          clearTimeout(pasteDebounceTimer);
          pasteDebounceTimer = setTimeout(() => {
            parsedRows = parseTextareaBatch(textarea.value);
            savedRows = [];
            activePreviewIndex = 0;
            setText(
              "batch-count-label",
              parsedRows.length > 0 ? `${parsedRows.length} filas detectadas` : ""
            );
            refreshLivePreview();
          }, 280);
        });
      }

      if (modeSelect) {
        modeSelect.addEventListener("change", () => {
          if (textarea && textarea.value.trim()) {
            parsedRows = parseTextareaBatch(textarea.value);
            savedRows = [];
            refreshLivePreview();
          }
        });
      }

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
            savedRows = [];
            activePreviewIndex = 0;
            refreshLivePreview();
            setText("batch-count-label", `${parsedRows.length} filas listas`);
            showBanner(
              "info",
              `Archivo "${file.name}" leído: ${parsedRows.length} registros listos para guardar en Neon.`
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
