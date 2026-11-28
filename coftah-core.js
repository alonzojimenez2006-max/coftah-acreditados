/**
 * ============================================================================
 * COFTAH ACREDITADOS - NÚCLEO CENTRAL DE PRODUCCIÓN (coftah-core.js)
 * Arquitectura: Neon PostgreSQL + Vercel Serverless (/api)
 * Gestiona peticiones HTTP seguras, tokens de sesión, Kill Switch global,
 * íconos, respaldo del logo, semáforo de vigencia y utilidades compartidas.
 * ============================================================================
 */

(function (window) {
  "use strict";

  // ==========================================================================
  // 1. CONFIGURACIÓN GENERAL
  // ==========================================================================
  // En Vercel dejar vacío ("") para usar el mismo dominio automáticamente.
  const API_BASE_URL = "";

  // URL pública definitiva para estampar dentro de los códigos QR impresos.
  // Si se deja vacío (""), detecta automáticamente el dominio actual de Vercel.
  const PUBLIC_BASE_URL = "";

  const STORAGE_TOKEN_KEY = "coftah_session_token_v1";
  const STORAGE_USER_KEY = "coftah_session_user_v1";

  // Respaldo vectorial SVG automático por si falta 'logo-coftah.png'
  const FALLBACK_LOGO_URI =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
        <defs>
          <linearGradient id="cg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#062444"/>
            <stop offset="100%" stop-color="#0068A5"/>
          </linearGradient>
        </defs>
        <path d="M96 34 A42 42 0 1 0 96 86 L80 74 A24 24 0 1 1 80 46 Z" fill="url(#cg)"/>
        <path d="M12 76 Q46 58 64 52 Q84 46 102 60 Q78 58 60 66 Q38 78 12 76 Z" fill="#F7B500"/>
      </svg>`
    );

  // ==========================================================================
  // 2. GESTIÓN DE SESIÓN Y CLIENTE HTTP HACIA /api
  // ==========================================================================
  function isLocalFileProtocol() {
    return window.location && window.location.protocol === "file:";
  }

  function getToken() {
    try {
      return window.localStorage.getItem(STORAGE_TOKEN_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function getStoredUser() {
    try {
      const raw = window.localStorage.getItem(STORAGE_USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setSession(token, user) {
    try {
      if (token) window.localStorage.setItem(STORAGE_TOKEN_KEY, token);
      if (user) window.localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
    } catch (_) {}
  }

  function clearSession() {
    try {
      window.localStorage.removeItem(STORAGE_TOKEN_KEY);
      window.localStorage.removeItem(STORAGE_USER_KEY);
    } catch (_) {}
  }

  function isDeveloperUser(user) {
    if (!user) return false;
    return String(user.rol || "").toLowerCase() === "superadmin_dev";
  }

  /**
   * Wrapper unificado para llamar a /api/* adjuntando automáticamente el token Bearer.
   */
  async function apiFetch(endpoint, options = {}) {
    if (isLocalFileProtocol()) {
      throw new Error(
        "Las funciones /api solo operan en servidor (Vercel o servidor local). Sube el proyecto a Vercel para conectar con Neon."
      );
    }

    const url = `${API_BASE_URL}${endpoint}`;
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    const token = getToken();
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      ...options,
      headers
    });

    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }

    if (!response.ok) {
      const err = new Error(
        (data && (data.error || data.message)) || `Error HTTP ${response.status}`
      );
      err.status = response.status;
      err.payload = data;
      throw err;
    }

    return data;
  }

  /**
   * Valida la sesión activa contra GET /api/auth.
   * Devuelve { token, user } si es válida, o null si expiró o no existe.
   */
  async function getSession() {
    const token = getToken();
    if (!token || isLocalFileProtocol()) return null;

    try {
      const res = await apiFetch("/api/auth", { method: "GET" });
      if (res && res.authenticated && res.user) {
        setSession(token, res.user);
        return { token, user: res.user };
      }
      clearSession();
      return null;
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        clearSession();
      }
      return null;
    }
  }

  async function signOut() {
    clearSession();
  }

  // ==========================================================================
  // 3. RESGUARDO DE LOGO E ÍCONOS LUCIDE
  // ==========================================================================
  function initLogoFallback() {
    const imgs = document.querySelectorAll(".coftah-logo-src");
    imgs.forEach((img) => {
      const applyFallback = () => {
        if (img.dataset.fallbackApplied === "true") return;
        img.dataset.fallbackApplied = "true";
        img.src = FALLBACK_LOGO_URI;
      };
      img.addEventListener("error", applyFallback);
      if (img.complete && img.naturalWidth === 0) {
        applyFallback();
      }
    });
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function getLogoPrimarySrc() {
    return "logo-coftah.png";
  }

  function getFallbackLogoUri() {
    return FALLBACK_LOGO_URI;
  }

  // ==========================================================================
  // 4. GUARDIÁN DEL INTERRUPTOR MAESTRO (KILL SWITCH GLOBAL VÍA /api/status)
  // ==========================================================================
  function updateStatusPill(isOnline, customLabel) {
    const pill = document.getElementById("system-status-pill");
    if (!pill) return;

    if (isOnline) {
      pill.className =
        "ml-2 px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-emerald-100 text-emerald-800 flex items-center gap-1";
      pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ${
        customLabel || "ONLINE"
      }`;
    } else {
      pill.className =
        "ml-2 px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-red-100 text-red-800 flex items-center gap-1";
      pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-red-600"></span> ${
        customLabel || "APAGADO"
      }`;
    }
  }

  function applyGlobalLockScreen(config) {
    const lockScreen = document.getElementById("global-lock-screen");
    if (!lockScreen) return;

    const titleEl = document.getElementById("lock-screen-title");
    const msgEl = document.getElementById("lock-screen-message");
    const codeEl = document.getElementById("lock-screen-code");
    const appWrapper = document.getElementById("app-wrapper");

    if (titleEl && config.titulo_bloqueo) titleEl.textContent = config.titulo_bloqueo;
    if (msgEl && config.mensaje_bloqueo) msgEl.textContent = config.mensaje_bloqueo;
    if (codeEl && config.codigo_error) codeEl.textContent = config.codigo_error;

    lockScreen.classList.remove("hidden");
    if (appWrapper) appWrapper.classList.add("hidden");
    updateStatusPill(false, "APAGADO");
    refreshIcons();
  }

  function removeGlobalLockScreen() {
    const lockScreen = document.getElementById("global-lock-screen");
    if (lockScreen) lockScreen.classList.add("hidden");
    updateStatusPill(true, "ONLINE");
  }

  async function checkSystemStatus() {
    const currentPage = document.body ? document.body.dataset.page : "";

    if (isLocalFileProtocol()) {
      updateStatusPill(true, "VISTA LOCAL");
      return {
        online: true,
        localMode: true,
        config: {
          estado: "ONLINE",
          titulo_bloqueo: "Plataforma Temporalmente Suspendida",
          mensaje_bloqueo: "Modo local detectado. Despliega en Vercel para activar la conexión a Neon.",
          codigo_error: "SYS_LOCAL_PREVIEW"
        }
      };
    }

    try {
      const data = await apiFetch("/api/status", { method: "GET" });
      const isOnline = String(data.estado || "ONLINE").toUpperCase() === "ONLINE";

      if (currentPage === "control-maestro") {
        updateStatusPill(isOnline, isOnline ? "ONLINE" : "APAGADO");
        return { online: isOnline, localMode: false, config: data };
      }

      if (!isOnline) {
        applyGlobalLockScreen(data);
        return { online: false, localMode: false, config: data };
      } else {
        removeGlobalLockScreen();
        return { online: true, localMode: false, config: data };
      }
    } catch (err) {
      console.warn("[COFTAH CORE] No se pudo consultar /api/status:", err.message);
      updateStatusPill(true, "ONLINE");
      return { online: true, localMode: false, config: null };
    }
  }

  // ==========================================================================
  // 5. UTILIDADES DE SEGURIDAD, FECHAS Y SEMÁFORO DE VIGENCIA
  // ==========================================================================
  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function normalizeCedula(raw) {
    if (!raw) return "";
    let cleaned = String(raw).trim().toUpperCase().replace(/[\s.]+/g, "");
    if (/^\d+$/.test(cleaned)) {
      cleaned = `V-${cleaned}`;
    } else if (/^[VEJP]\d+$/.test(cleaned)) {
      cleaned = `${cleaned.charAt(0)}-${cleaned.slice(1)}`;
    }
    return cleaned;
  }

  function generateParticipantHash(nombre) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let randomPart = "";
    const array = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(array);
      for (let i = 0; i < array.length; i++) {
        randomPart += chars[array[i] % chars.length];
      }
    } else {
      for (let i = 0; i < 8; i++) {
        randomPart += chars[Math.floor(Math.random() * chars.length)];
      }
    }
    const initials =
      (nombre || "XX")
        .trim()
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase())
        .join("")
        .replace(/[^A-Z]/g, "")
        .substring(0, 2) || "CF";
    return `COF-${randomPart}-${initials}`;
  }

  function generateCertificateCode(index = 0) {
    const year = new Date().getFullYear();
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let suffix = "";
    for (let i = 0; i < 5; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    const seq = String((index + 1) % 1000).padStart(3, "0");
    return `CERT-${year}-${suffix}${seq}`;
  }

  function buildExpedienteUrl(hash, certCode) {
    let base = PUBLIC_BASE_URL.trim().replace(/\/+$/, "");
    if (!base) {
      const origin = window.location.origin;
      const dir = window.location.pathname.replace(/\/[^/]*$/, "");
      base = origin === "null" || isLocalFileProtocol() ? "https://acreditados.coftah.com" : `${origin}${dir}`;
    }
    const params = new URLSearchParams();
    if (hash) params.set("exp", hash);
    if (certCode) params.set("cert", certCode);
    return `${base}/expediente.html?${params.toString()}`;
  }

  function parseFlexibleDate(val) {
    if (val === null || val === undefined) return null;
    if (val instanceof Date && !isNaN(val.getTime())) {
      return new Date(val.getFullYear(), val.getMonth(), val.getDate());
    }
    if (typeof val === "number" && val > 20000 && val < 90000) {
      const utcDays = Math.floor(val - 25569);
      const d = new Date(utcDays * 86400 * 1000);
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }

    const str = String(val).trim();
    if (!str || str === "-" || str.toLowerCase().includes("permanente") || str.toLowerCase() === "n/a") {
      return null;
    }

    const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      return new Date(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10));
    }

    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmyMatch) {
      return new Date(parseInt(dmyMatch[3], 10), parseInt(dmyMatch[2], 10) - 1, parseInt(dmyMatch[1], 10));
    }

    return null;
  }

  function toISODate(val) {
    const d = parseFlexibleDate(val);
    if (!d) return null;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function formatDateDMY(val, emptyLabel = "Permanente") {
    const d = parseFlexibleDate(val);
    if (!d) return emptyLabel;
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  function evaluateCourseStatus(vencimientoVal) {
    const expDate = parseFlexibleDate(vencimientoVal);
    if (!expDate) {
      return {
        code: "PERMANENTE",
        label: "Vigencia Permanente",
        shortLabel: "Permanente",
        daysLeft: null,
        badgeClass: "bg-sky-100 text-coftah-blue border border-sky-300",
        dotClass: "bg-coftah-blue"
      };
    }

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffMs = expDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    const formatted = formatDateDMY(expDate);

    if (diffDays < 0) {
      return {
        code: "VENCIDO",
        label: `Vencido el ${formatted} (Requiere Recertificación)`,
        shortLabel: "Vencido",
        daysLeft: diffDays,
        badgeClass: "bg-red-100 text-red-800 border border-red-300",
        dotClass: "bg-red-600"
      };
    } else if (diffDays <= 30) {
      return {
        code: "POR_VENCER",
        label: `Por Vencer: ${formatted} (Quedan ${diffDays} días)`,
        shortLabel: "Por Vencer",
        daysLeft: diffDays,
        badgeClass: "bg-amber-100 text-amber-900 border border-amber-400",
        dotClass: "bg-amber-500"
      };
    } else {
      return {
        code: "VIGENTE",
        label: `Vigente hasta ${formatted} (${diffDays} días disp.)`,
        shortLabel: "Vigente",
        daysLeft: diffDays,
        badgeClass: "bg-emerald-100 text-emerald-800 border border-emerald-300",
        dotClass: "bg-emerald-600"
      };
    }
  }

  function summarizeParticipantStatus(cursos) {
    if (!Array.isArray(cursos) || cursos.length === 0) {
      return {
        code: "SIN_CURSOS",
        html: `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600">Sin Formaciones</span>`
      };
    }
    const statuses = cursos.map((c) => evaluateCourseStatus(c.fecha_vencimiento));
    const hasExpired = statuses.some((s) => s.code === "VENCIDO");
    const hasExpiring = statuses.some((s) => s.code === "POR_VENCER");

    if (hasExpired) {
      return {
        code: "VENCIDO",
        html: `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900">Con Cursos Vencidos</span>`
      };
    }
    if (hasExpiring) {
      return {
        code: "POR_VENCER",
        html: `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-yellow-100 text-yellow-800">Próximo a Vencer</span>`
      };
    }
    return {
      code: "VIGENTE",
      html: `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">100% Vigente</span>`
    };
  }

  // Inicialización automática de logo e íconos al cargar cualquier HTML
  window.addEventListener("DOMContentLoaded", () => {
    initLogoFallback();
    refreshIcons();
  });

  window.CoftahCore = {
    isLocalFileProtocol,
    apiFetch,
    getToken,
    getStoredUser,
    setSession,
    clearSession,
    getSession,
    isDeveloperUser,
    signOut,
    checkSystemStatus,
    updateStatusPill,
    applyGlobalLockScreen,
    removeGlobalLockScreen,
    refreshIcons,
    initLogoFallback,
    getLogoPrimarySrc,
    getFallbackLogoUri,
    escapeHtml,
    normalizeCedula,
    generateParticipantHash,
    generateCertificateCode,
    buildExpedienteUrl,
    parseFlexibleDate,
    toISODate,
    formatDateDMY,
    evaluateCourseStatus,
    summarizeParticipantStatus
  };
})(window);