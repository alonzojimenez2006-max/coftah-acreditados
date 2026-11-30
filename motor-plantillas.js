/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE PLANTILLAS, FONDOS Y EXPORTACIÓN PDF/ZIP
 * Archivo: motor-plantillas.js
 * Calibrado a formato Carta Horizontal (1100 x 850 px) según CERTIFICADO.pdf
 * Soporta: Código de Certificado, Código de Credencial, Ubicación y QR.
 * Requiere: coftah-core.js, QRious, jsPDF, JSZip
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const STORAGE_KEY_BG = "coftah_custom_backgrounds_v1";
  const STORAGE_KEY_OVERLAY = "coftah_clean_overlay_v1";
  const DEFAULT_CERT_BG_SRC = "fondo-certificado.png";

  const MONTHS_ES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];

  // ==========================================================================
  // 1. CONFIGURACIÓN EDITABLE DE COORDENADAS (CARTA HORIZONTAL 1100x850)
  // ==========================================================================
  const LAYOUT_CONFIG = {
    cert: {
      width: 1100,
      height: 850,
      maxTextWidth: 860,
      nombre: { x: 550, y: 308, maxFont: 36, minFont: 22, color: "#062444" },
      cedula: { x: 550, y: 346, fontSize: 21, color: "#062444" },
      intro: { x: 550, y: 388, fontSize: 18, color: "#1E293B" },
      formacion: { x: 550, y: 426, maxFont: 21, minFont: 15, lineHeight: 27, maxLines: 3, color: "#062444" },
      horasUbicacion: { x: 550, y: 516, fontSize: 17, color: "#1E293B" },
      notaCredencial: { x: 550, y: 548, fontSize: 15, color: "#334155" },
      fecha: { x: 550, y: 582, fontSize: 17, color: "#062444" },
      // Esquina superior derecha (zona libre sin tocar título, firmas ni logos)
      qr: { x: 945, y: 44, size: 110 },
      codigoCert: { x: 1000, y: 170, fontSize: 11, color: "#062444" }
    },
    cred: {
      width: 420,
      height: 660,
      maxTextWidth: 350,
      badge: { x: 30, y: 162, width: 360, height: 34 },
      nombre: { x: 210, y: 234, maxFont: 21, minFont: 14, color: "#062444" },
      cedula: { x: 210, y: 259, fontSize: 15, color: "#0068A5" },
      codigoCred: { x: 210, y: 280, fontSize: 12, color: "#B45309" },
      formacion: { x: 210, y: 334, maxFont: 14, minFont: 10, color: "#062444" },
      fechas: { x: 210, y: 362, fontSize: 12, color: "#0F172A" },
      qr: { x: 128, y: 394, size: 164 },
      qrLabel: { x: 210, y: 578, fontSize: 11, color: "#062444" }
    }
  };

  // ==========================================================================
  // 2. GESTIÓN DE FONDOS PERSONALIZADOS, FONDO BASE Y LOGO
  // ==========================================================================
  let cleanOverlayMode = true;
  const customBackgroundDataUrls = {};
  const customBackgroundImages = {};
  let defaultCertBgImg = null;
  let logoImageObj = null;
  let logoReady = false;

  function normalizeRoleKey(perfil) {
    const p = String(perfil || "operador").trim().toLowerCase();
    if (p.includes("supervisor")) return "supervisor";
    if (p.includes("h2s") || p.includes("especialista")) return "especialista h2s";
    if (p.includes("general") || p.includes("admin")) return "general";
    return "operador";
  }

  function makeBgKey(role, docType) {
    return `${normalizeRoleKey(role)}::${docType}`;
  }

  function loadImageFromSrc(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function initStaticAssets() {
    if (window.CoftahCore) {
      let img = await loadImageFromSrc(CoftahCore.getLogoPrimarySrc());
      if (!img) img = await loadImageFromSrc(CoftahCore.getFallbackLogoUri());
      logoImageObj = img;
      logoReady = Boolean(img);
    }
    defaultCertBgImg = await loadImageFromSrc(DEFAULT_CERT_BG_SRC);
  }

  function persistBackgroundsToStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(customBackgroundDataUrls));
    } catch (_) {
      console.warn("[COFTAH TEMPLATES] Fondo activo solo en memoria.");
    }
  }

  async function restoreStateFromStorage() {
    try {
      const savedOverlay = window.localStorage.getItem(STORAGE_KEY_OVERLAY);
      if (savedOverlay !== null) cleanOverlayMode = savedOverlay === "true";

      const savedBgs = window.localStorage.getItem(STORAGE_KEY_BG);
      if (savedBgs) {
        const parsed = JSON.parse(savedBgs);
        for (const [key, dataUrl] of Object.entries(parsed || {})) {
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
            customBackgroundDataUrls[key] = dataUrl;
            const img = await loadImageFromSrc(dataUrl);
            if (img) customBackgroundImages[key] = img;
          }
        }
      }
    } catch (_) {}
  }

  async function setCustomBackground(role, docType, dataUrl) {
    const key = makeBgKey(role, docType);
    customBackgroundDataUrls[key] = dataUrl;
    const img = await loadImageFromSrc(dataUrl);
    if (img) customBackgroundImages[key] = img;
    persistBackgroundsToStorage();
    return Boolean(img);
  }

  function clearCustomBackground(role, docType) {
    const key = makeBgKey(role, docType);
    delete customBackgroundDataUrls[key];
    delete customBackgroundImages[key];
    persistBackgroundsToStorage();
  }

  function hasCustomBackground(role, docType) {
    return Boolean(customBackgroundImages[makeBgKey(role, docType)]);
  }

  function getCustomBackgroundImage(role, docType) {
    const custom = customBackgroundImages[makeBgKey(role, docType)];
    if (custom) return custom;
    if (docType === "cert" && defaultCertBgImg) return defaultCertBgImg;
    return null;
  }

  function setCleanOverlayMode(enabled) {
    cleanOverlayMode = Boolean(enabled);
    try {
      window.localStorage.setItem(STORAGE_KEY_OVERLAY, String(cleanOverlayMode));
    } catch (_) {}
  }

  function getCleanOverlayMode() {
    return cleanOverlayMode;
  }

  // ==========================================================================
  // 3. HELPERS GRÁFICOS Y DE FORMATO
  // ==========================================================================
  function getRoleTheme(perfil) {
    const p = String(perfil || "").toLowerCase();
    if (p.includes("supervisor")) return { primary: "#062444", accent: "#F7B500", badge: "SUPERVISOR ACREDITADO" };
    if (p.includes("h2s") || p.includes("especialista")) return { primary: "#004E7C", accent: "#F59E0B", badge: "ESPECIALISTA H2S / SHA" };
    if (p.includes("general") || p.includes("admin")) return { primary: "#1E3A8A", accent: "#38BDF8", badge: "PERSONAL ACREDITADO" };
    return { primary: "#0068A5", accent: "#F7B500", badge: "OPERADOR CERTIFICADO" };
  }

  function formatCedulaVisual(cedulaRaw) {
    const clean = String(cedulaRaw || "").trim().toUpperCase();
    const match = clean.match(/^([VEJP])[-.\s]*(\d+)$/);
    if (!match) return clean;
    const digits = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${match[1]}.-${digits}`;
  }

  function formatLongDateES(dateVal) {
    const d = window.CoftahCore ? CoftahCore.parseFlexibleDate(dateVal) : null;
    if (!d) return String(dateVal || "");
    const day = String(d.getDate()).padStart(2, "0");
    const month = MONTHS_ES[d.getMonth()] || "";
    return `${day} de ${month} de ${d.getFullYear()}`;
  }

  function drawFittedText(ctx, text, x, y, maxWidth, maxFontSize, minFontSize, weight = "bold") {
    const safeText = String(text || "");
    let size = maxFontSize;
    ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`;
    while (ctx.measureText(safeText).width > maxWidth && size > minFontSize) {
      size -= 1;
      ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`;
    }
    let finalText = safeText;
    if (ctx.measureText(finalText).width > maxWidth) {
      while (finalText.length > 3 && ctx.measureText(finalText + "…").width > maxWidth) {
        finalText = finalText.slice(0, -1);
      }
      finalText += "…";
    }
    ctx.fillText(finalText, x, y);
  }

  function drawWrappedText(ctx, text, x, startY, maxWidth, fontSize, lineHeight, maxLines, weight = "bold") {
    ctx.font = `${weight} ${fontSize}px Inter, Arial, sans-serif`;
    const words = String(text || "").split(/\s+/);
    const lines = [];
    let currentLine = "";

    for (let i = 0; i < words.length; i++) {
      const testLine = currentLine ? `${currentLine} ${words[i]}` : words[i];
      if (ctx.measureText(testLine).width > maxWidth && currentLine) {
        lines.push(currentLine);
        currentLine = words[i];
        if (lines.length === maxLines - 1) {
          const rest = words.slice(i).join(" ");
          lines.push(rest);
          currentLine = "";
          break;
        }
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) lines.push(currentLine);

    lines.slice(0, maxLines).forEach((line, idx) => {
      drawFittedText(ctx, line, x, startY + idx * lineHeight, maxWidth, fontSize, Math.max(12, fontSize - 4), weight);
    });
    return lines.length;
  }

  function renderQrToHiddenCanvas(urlText) {
    const qrCanvas = document.getElementById("hidden-qr-canvas");
    if (!qrCanvas || !window.QRious) return null;
    new window.QRious({
      element: qrCanvas,
      value: urlText,
      size: 240,
      background: "#FFFFFF",
      foreground: "#062444",
      level: "H"
    });
    return qrCanvas;
  }

  // ==========================================================================
  // 4. RENDERIZADO DE CERTIFICADO HORIZONTAL (1100 x 850 px)
  // ==========================================================================
  function renderCertificateOnCanvas(canvas, data) {
    if (!canvas) return;
    const cfg = LAYOUT_CONFIG.cert;
    if (canvas.width !== cfg.width) canvas.width = cfg.width;
    if (canvas.height !== cfg.height) canvas.height = cfg.height;

    const ctx = canvas.getContext("2d");
    const W = cfg.width;
    const H = cfg.height;
    const theme = getRoleTheme(data.perfil);
    const activeBg = getCustomBackgroundImage(data.perfil, "cert");
    const useCleanOverlay = Boolean(activeBg && cleanOverlayMode);

    ctx.clearRect(0, 0, W, H);

    if (activeBg) {
      ctx.drawImage(activeBg, 0, 0, W, H);
    } else {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, W, H);
    }

    // Marco base de respaldo solo si aún no se subió fondo-certificado.png
    if (!useCleanOverlay) {
      ctx.fillStyle = "#062444";
      ctx.fillRect(0, 0, W, 28);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(0, 28, W, 8);
      ctx.strokeStyle = "#0068A5";
      ctx.lineWidth = 3;
      ctx.strokeRect(28, 52, W - 56, H - 84);
      if (logoReady && logoImageObj) ctx.drawImage(logoImageObj, 60, 75, 95, 95);

      ctx.textAlign = "center";
      ctx.fillStyle = "#062444";
      ctx.font = "bold 36px Inter, Arial, sans-serif";
      ctx.fillText("CERTIFICADO", W / 2, 130);
      ctx.font = "600 22px Inter, Arial, sans-serif";
      ctx.fillText("de Asistencia", W / 2, 165);
      ctx.fillStyle = "#475569";
      ctx.font = "18px Inter, Arial, sans-serif";
      ctx.fillText("Orgullosamente entregado a:", W / 2, 235);
    }

    // --- BLOQUE CENTRAL DINÁMICO (CALIBRADO AL FORMATO LLENO) ---
    ctx.textAlign = "center";

    // 1. Nombre completo en mayúsculas
    ctx.fillStyle = cfg.nombre.color;
    drawFittedText(
      ctx,
      String(data.nombre || "").toUpperCase(),
      cfg.nombre.x,
      cfg.nombre.y,
      cfg.maxTextWidth,
      cfg.nombre.maxFont,
      cfg.nombre.minFont,
      "bold"
    );

    // 2. Cédula formateada (C.I: V.-16.251.498)
    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I: ${formatCedulaVisual(data.cedula)}`, cfg.cedula.x, cfg.cedula.y);

    // 3. Frase introductoria
    ctx.fillStyle = cfg.intro.color;
    ctx.font = `500 ${cfg.intro.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText("Por haber culminado la Acción de Formación", cfg.intro.x, cfg.intro.y);

    // 4. Nombre de la formación entre comillas (multilínea automático)
    ctx.fillStyle = cfg.formacion.color;
    const quotedCourse = `"${String(data.formacion || "").trim().toUpperCase()}"`;
    const linesUsed = drawWrappedText(
      ctx,
      quotedCourse,
      cfg.formacion.x,
      cfg.formacion.y,
      cfg.maxTextWidth,
      cfg.formacion.maxFont,
      cfg.formacion.lineHeight,
      cfg.formacion.maxLines,
      "bold"
    );

    const extraOffset = Math.max(0, linesUsed - 2) * 16;

    // 5. Horas y ubicación
    const horasStr = String(data.horas || 8).padStart(2, "0");
    const ubicacionStr = String(data.ubicacion || "").trim();
    const horasLine = ubicacionStr
      ? `(${horasStr} horas) en la ciudad de ${ubicacionStr}.`
      : `(${horasStr} horas académicas).`;
    ctx.fillStyle = cfg.horasUbicacion.color;
    drawFittedText(ctx, horasLine, cfg.horasUbicacion.x, cfg.horasUbicacion.y + extraOffset, cfg.maxTextWidth, cfg.horasUbicacion.fontSize, 13, "600");

    // 6. Nota de credencial de aprobación
    ctx.fillStyle = cfg.notaCredencial.color;
    ctx.font = `500 ${cfg.notaCredencial.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      "Este certificado viene acompañado con una Credencial de Aprobación.",
      cfg.notaCredencial.x,
      cfg.notaCredencial.y + extraOffset
    );

    // 7. Fecha en español
    ctx.fillStyle = cfg.fecha.color;
    ctx.font = `bold ${cfg.fecha.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Fecha: ${formatLongDateES(data.fecha_emision_iso || data.emision)}.`,
      cfg.fecha.x,
      cfg.fecha.y + extraOffset
    );

    // 8. Código QR + Código de Certificado (esquina superior derecha)
    const certCode = data.codigo || "CERT-PENDIENTE";
    const qrUrl = CoftahCore.buildExpedienteUrl(data.hash, certCode);
    const qrCanvas = renderQrToHiddenCanvas(qrUrl);
    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.strokeRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.drawImage(qrCanvas, cfg.qr.x, cfg.qr.y, cfg.qr.size, cfg.qr.size);
    }

    ctx.fillStyle = cfg.codigoCert.color;
    ctx.font = `bold ${cfg.codigoCert.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`CÓD: ${certCode}`, cfg.codigoCert.x, cfg.codigoCert.y);
  }

  // ==========================================================================
  // 5. RENDERIZADO DE CREDENCIAL / CARNÉ (420 x 660 px)
  // ==========================================================================
  function renderCredentialOnCanvas(canvas, data) {
    if (!canvas) return;
    const cfg = LAYOUT_CONFIG.cred;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const theme = getRoleTheme(data.perfil);
    const customBg = getCustomBackgroundImage(data.perfil, "cred");
    const useCleanOverlay = Boolean(customBg && cleanOverlayMode);

    ctx.clearRect(0, 0, W, H);
    if (customBg) {
      ctx.drawImage(customBg, 0, 0, W, H);
    } else {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, W, H);
    }

    if (!useCleanOverlay) {
      ctx.fillStyle = "#062444";
      ctx.fillRect(0, 0, W, 132);
      ctx.fillStyle = "#F7B500";
      ctx.fillRect(0, 132, W, 10);

      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(70, 66, 40, 0, Math.PI * 2);
      ctx.fill();
      if (logoReady && logoImageObj) ctx.drawImage(logoImageObj, 36, 32, 68, 68);

      ctx.textAlign = "left";
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 22px Inter, Arial, sans-serif";
      ctx.fillText("COFTAH", 126, 60);
      ctx.fillStyle = "#F7B500";
      ctx.font = "bold 18px Inter, Arial, sans-serif";
      ctx.fillText("ACREDITADOS", 126, 84);
      ctx.fillStyle = "#E0F2FE";
      ctx.font = "11px Inter, Arial, sans-serif";
      ctx.fillText("CREDENCIAL DE APROBACIÓN", 126, 104);

      ctx.fillStyle = theme.primary;
      ctx.fillRect(cfg.badge.x, cfg.badge.y, cfg.badge.width, cfg.badge.height);
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.font = "bold 14px Inter, Arial, sans-serif";
      ctx.fillText(theme.badge, W / 2, cfg.badge.y + 22);

      ctx.fillStyle = "#F4F7FB";
      ctx.fillRect(30, 294, W - 60, 86);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.strokeRect(30, 294, W - 60, 86);

      ctx.fillStyle = "#64748B";
      ctx.font = "bold 10px Inter, Arial, sans-serif";
      ctx.fillText("FORMACIÓN ACREDITADA:", W / 2, 312);

      ctx.fillStyle = "#64748B";
      ctx.font = "10px Inter, Arial, sans-serif";
      ctx.fillText("Escanee el QR para verificar historial y vigencia en vivo", W / 2, 600);

      ctx.fillStyle = "#062444";
      ctx.fillRect(0, H - 32, W, 32);
      ctx.fillStyle = "#F7B500";
      ctx.font = "bold 11px Inter, Arial, sans-serif";
      ctx.fillText("VALIDACIÓN ONLINE: COFTAH ACREDITADOS", W / 2, H - 12);
    }

    ctx.textAlign = "center";

    ctx.fillStyle = cfg.nombre.color;
    drawFittedText(ctx, String(data.nombre || "").toUpperCase(), cfg.nombre.x, cfg.nombre.y, cfg.maxTextWidth, cfg.nombre.maxFont, cfg.nombre.minFont, "bold");

    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I.: ${formatCedulaVisual(data.cedula)}`, cfg.cedula.x, cfg.cedula.y);

    // Código de Credencial dedicado
    const credCode = data.codigo_credencial || data.codigo || "CRED-PENDIENTE";
    ctx.fillStyle = cfg.codigoCred.color;
    ctx.font = `bold ${cfg.codigoCred.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`CÓD. CREDENCIAL: ${credCode}`, cfg.codigoCred.x, cfg.codigoCred.y);

    ctx.fillStyle = cfg.formacion.color;
    drawFittedText(ctx, data.formacion, cfg.formacion.x, cfg.formacion.y, cfg.maxTextWidth - 16, cfg.formacion.maxFont, cfg.formacion.minFont, "bold");

    ctx.fillStyle = cfg.fechas.color;
    ctx.font = `bold ${cfg.fechas.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`Emisión: ${data.emision}  |  Vence: ${data.vencimiento || "Permanente"}`, cfg.fechas.x, cfg.fechas.y);

    const qrUrl = CoftahCore.buildExpedienteUrl(data.hash, data.codigo);
    const qrCanvas = renderQrToHiddenCanvas(qrUrl);
    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.drawImage(qrCanvas, cfg.qr.x, cfg.qr.y, cfg.qr.size, cfg.qr.size);
    }

    ctx.fillStyle = cfg.qrLabel.color;
    ctx.font = `bold ${cfg.qrLabel.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`EXPEDIENTE: ${data.hash}`, cfg.qrLabel.x, cfg.qrLabel.y);
  }

  function drawLivePreviews(sampleData) {
    const certCanvas = document.getElementById("certificate-preview-canvas");
    const credCanvas = document.getElementById("credential-preview-canvas");
    if (certCanvas) renderCertificateOnCanvas(certCanvas, sampleData);
    if (credCanvas) renderCredentialOnCanvas(credCanvas, sampleData);
  }

  // ==========================================================================
  // 6. EXPORTACIONES PDF CONSOLIDADO (HORIZONTAL) Y ZIP DE CREDENCIALES
  // ==========================================================================
  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function exportConsolidatedCertificatesPDF(rows, onProgress) {
    const { jsPDF } = window.jspdf;
    const cfg = LAYOUT_CONFIG.cert;
    const pdf = new jsPDF({
      orientation: "landscape",
      unit: "px",
      format: [cfg.width, cfg.height],
      compress: true
    });

    const offscreen = document.createElement("canvas");
    offscreen.width = cfg.width;
    offscreen.height = cfg.height;

    for (let i = 0; i < rows.length; i++) {
      renderCertificateOnCanvas(offscreen, rows[i]);
      const imgData = offscreen.toDataURL("image/jpeg", 0.94);
      if (i > 0) pdf.addPage([cfg.width, cfg.height], "landscape");
      pdf.addImage(imgData, "JPEG", 0, 0, cfg.width, cfg.height);
      if (typeof onProgress === "function") onProgress(i + 1, rows.length);
      if ((i + 1) % 5 === 0) await yieldToBrowser();
    }

    const stamp = new Date().toISOString().slice(0, 10);
    pdf.save(`COFTAH_Certificados_Consolidados_${stamp}.pdf`);
  }

  function sanitizeFileNamePart(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  async function exportIndividualCredentialsZIP(rows, onProgress) {
    const zip = new window.JSZip();
    const { jsPDF } = window.jspdf;
    const cfg = LAYOUT_CONFIG.cred;
    const offscreen = document.createElement("canvas");
    offscreen.width = cfg.width;
    offscreen.height = cfg.height;
    const usedNames = new Map();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      renderCredentialOnCanvas(offscreen, row);
      const imgData = offscreen.toDataURL("image/jpeg", 0.94);

      const singlePdf = new jsPDF({
        orientation: "portrait",
        unit: "px",
        format: [cfg.width, cfg.height],
        compress: true
      });
      singlePdf.addImage(imgData, "JPEG", 0, 0, cfg.width, cfg.height);

      const safeCedula = sanitizeFileNamePart(row.cedula);
      const safeName = sanitizeFileNamePart(row.nombre);
      const safeCred = sanitizeFileNamePart(row.codigo_credencial || row.perfil);
      const baseKey = `Credencial_${safeCedula}_${safeName}_${safeCred}`;
      const count = (usedNames.get(baseKey) || 0) + 1;
      usedNames.set(baseKey, count);
      const fileName = count === 1 ? `${baseKey}.pdf` : `${baseKey}_${count}.pdf`;

      zip.file(fileName, singlePdf.output("arraybuffer"));
      if (typeof onProgress === "function") onProgress(i + 1, rows.length);
      if ((i + 1) % 5 === 0) await yieldToBrowser();
    }

    const blob = await zip.generateAsync({ type: "blob" });
    const stamp = new Date().toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `COFTAH_Credenciales_Individuales_${stamp}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  window.addEventListener("DOMContentLoaded", async () => {
    await Promise.all([initStaticAssets(), restoreStateFromStorage()]);
    const roleSelect = document.getElementById("bg-editor-role");
    if (roleSelect) roleSelect.dispatchEvent(new Event("change"));
  });

  window.CoftahTemplates = {
    LAYOUT_CONFIG,
    renderCertificateOnCanvas,
    renderCredentialOnCanvas,
    drawLivePreviews,
    setCustomBackground,
    clearCustomBackground,
    hasCustomBackground,
    setCleanOverlayMode,
    getCleanOverlayMode,
    exportConsolidatedCertificatesPDF,
    exportIndividualCredentialsZIP
  };
})(window, document);
