/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE PLANTILLAS, FONDOS Y EXPORTACIÓN PDF/ZIP
 * Archivo: motor-plantillas.js
 * Requiere: coftah-core.js, QRious, jsPDF, JSZip
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const STORAGE_KEY_BG = "coftah_custom_backgrounds_v1";
  const STORAGE_KEY_OVERLAY = "coftah_clean_overlay_v1";

  // ==========================================================================
  // 1. CONFIGURACIÓN EDITABLE DE COORDENADAS Y DIMENSIONES
  // ==========================================================================
  const LAYOUT_CONFIG = {
    cert: {
      width: 800,
      height: 560,
      maxTextWidth: 660,
      nombre: { x: 400, y: 232, maxFont: 30, minFont: 18, color: "#062444" },
      cedula: { x: 400, y: 260, fontSize: 16, color: "#0068A5" },
      formacion: { x: 400, y: 340, maxFont: 22, minFont: 14, color: "#062444" },
      detalles: { x: 400, y: 372, fontSize: 13, color: "#334155" },
      qr: { x: 635, y: 390, size: 110 },
      qrLabel: { x: 690, y: 512, fontSize: 9, color: "#062444" }
    },
    cred: {
      width: 420,
      height: 660,
      maxTextWidth: 350,
      badge: { x: 30, y: 168, width: 360, height: 36 },
      nombre: { x: 210, y: 245, maxFont: 22, minFont: 14, color: "#062444" },
      cedula: { x: 210, y: 272, fontSize: 16, color: "#0068A5" },
      formacion: { x: 210, y: 336, maxFont: 14, minFont: 10, color: "#062444" },
      fechas: { x: 210, y: 364, fontSize: 12, color: "#0F172A" },
      qr: { x: 125, y: 395, size: 170 },
      qrLabel: { x: 210, y: 585, fontSize: 12, color: "#062444" }
    }
  };

  // ==========================================================================
  // 2. GESTIÓN DE FONDOS PERSONALIZADOS Y LOGO INSTITUCIONAL
  // ==========================================================================
  let cleanOverlayMode = true;
  const customBackgroundDataUrls = {};
  const customBackgroundImages = {};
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

  async function initInstitutionalLogo() {
    if (!window.CoftahCore) return;
    let img = await loadImageFromSrc(CoftahCore.getLogoPrimarySrc());
    if (!img) {
      img = await loadImageFromSrc(CoftahCore.getFallbackLogoUri());
    }
    logoImageObj = img;
    logoReady = Boolean(img);
  }

  function persistBackgroundsToStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(customBackgroundDataUrls));
    } catch (err) {
      console.warn("[COFTAH TEMPLATES] Fondo activo solo en memoria (límite de almacenamiento local alcanzado).");
    }
  }

  async function restoreStateFromStorage() {
    try {
      const savedOverlay = window.localStorage.getItem(STORAGE_KEY_OVERLAY);
      if (savedOverlay !== null) {
        cleanOverlayMode = savedOverlay === "true";
      }
      const savedBgs = window.localStorage.getItem(STORAGE_KEY_BG);
      if (savedBgs) {
        const parsed = JSON.parse(savedBgs);
        const entries = Object.entries(parsed || {});
        for (const [key, dataUrl] of entries) {
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
            customBackgroundDataUrls[key] = dataUrl;
            const img = await loadImageFromSrc(dataUrl);
            if (img) customBackgroundImages[key] = img;
          }
        }
      }
    } catch (err) {
      console.warn("[COFTAH TEMPLATES] No se pudieron restaurar fondos previos:", err);
    }
  }

  async function setCustomBackground(role, docType, dataUrl) {
    const key = makeBgKey(role, docType);
    customBackgroundDataUrls[key] = dataUrl;
    const img = await loadImageFromSrc(dataUrl);
    if (img) {
      customBackgroundImages[key] = img;
    }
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
    const key = makeBgKey(role, docType);
    return Boolean(customBackgroundImages[key]);
  }

  function getCustomBackgroundImage(role, docType) {
    const key = makeBgKey(role, docType);
    return customBackgroundImages[key] || null;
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
  // 3. HELPERS GRÁFICOS (TEMAS POR PERFIL, AUTO-AJUSTE DE TEXTO Y QR)
  // ==========================================================================
  function getRoleTheme(perfil) {
    const p = String(perfil || "").toLowerCase();
    if (p.includes("supervisor")) {
      return { primary: "#062444", accent: "#F7B500", badge: "SUPERVISOR ACREDITADO" };
    }
    if (p.includes("h2s") || p.includes("especialista")) {
      return { primary: "#004E7C", accent: "#F59E0B", badge: "ESPECIALISTA H2S / SHA" };
    }
    if (p.includes("general") || p.includes("admin")) {
      return { primary: "#1E3A8A", accent: "#38BDF8", badge: "PERSONAL ACREDITADO" };
    }
    return { primary: "#0068A5", accent: "#F7B500", badge: "OPERADOR CERTIFICADO" };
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
  // 4. RENDERIZADO DE CERTIFICADO (800 x 560 px)
  // ==========================================================================
  function renderCertificateOnCanvas(canvas, data) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const cfg = LAYOUT_CONFIG.cert;
    const W = canvas.width;
    const H = canvas.height;
    const theme = getRoleTheme(data.perfil);
    const customBg = getCustomBackgroundImage(data.perfil, "cert");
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
      ctx.fillRect(0, 0, W, 26);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(0, 26, W, 8);

      ctx.strokeStyle = "#0068A5";
      ctx.lineWidth = 3;
      ctx.strokeRect(24, 48, W - 48, H - 72);

      ctx.strokeStyle = "#F7B500";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(30, 54, W - 60, H - 84);

      if (logoReady && logoImageObj) {
        ctx.drawImage(logoImageObj, 50, 70, 85, 85);
      }

      ctx.textAlign = "center";
      ctx.fillStyle = "#062444";
      ctx.font = "bold 24px Inter, Arial, sans-serif";
      ctx.fillText("COFTAH ACREDITADOS", W / 2, 95);

      ctx.fillStyle = "#0068A5";
      ctx.font = "bold 12px Inter, Arial, sans-serif";
      ctx.fillText("CENTRO DE FORMACIÓN TÉCNICA Y CERTIFICACIÓN DE COMPETENCIAS", W / 2, 116);

      ctx.fillStyle = theme.primary;
      ctx.fillRect(W / 2 - 110, 130, 220, 24);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 11px Inter, Arial, sans-serif";
      ctx.fillText(theme.badge, W / 2, 146);

      ctx.fillStyle = "#475569";
      ctx.font = "14px Inter, Arial, sans-serif";
      ctx.fillText("Otorga el presente Certificado Oficial a:", W / 2, 190);

      ctx.fillStyle = "#F7B500";
      ctx.fillRect(W / 2 - 160, 274, 320, 3);

      ctx.fillStyle = "#475569";
      ctx.font = "14px Inter, Arial, sans-serif";
      ctx.fillText("Por haber aprobado satisfactoriamente la formación en:", W / 2, 305);

      ctx.strokeStyle = "#94A3B8";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(110, H - 85);
      ctx.lineTo(290, H - 85);
      ctx.moveTo(350, H - 85);
      ctx.lineTo(530, H - 85);
      ctx.stroke();

      ctx.fillStyle = "#062444";
      ctx.font = "bold 12px Inter, Arial, sans-serif";
      ctx.fillText("Dirección Académica COFTAH", 200, H - 67);
      ctx.fillText("Gerencia de Certificación SHA", 440, H - 67);
    }

    ctx.textAlign = "center";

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

    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`Documento de Identidad: ${data.cedula}`, cfg.cedula.x, cfg.cedula.y);

    ctx.fillStyle = cfg.formacion.color;
    drawFittedText(
      ctx,
      data.formacion,
      cfg.formacion.x,
      cfg.formacion.y,
      cfg.maxTextWidth,
      cfg.formacion.maxFont,
      cfg.formacion.minFont,
      "bold"
    );

    ctx.fillStyle = cfg.detalles.color;
    ctx.font = `600 ${cfg.detalles.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Intensidad: ${data.horas} Horas Académicas   |   Emisión: ${data.emision}   |   Vencimiento: ${
        data.vencimiento || "Permanente"
      }`,
      cfg.detalles.x,
      cfg.detalles.y
    );

    const qrUrl = CoftahCore.buildExpedienteUrl(data.hash, data.codigo);
    const qrCanvas = renderQrToHiddenCanvas(qrUrl);
    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cfg.qr.x - 4, cfg.qr.y - 4, cfg.qr.size + 8, cfg.qr.size + 8);
      ctx.drawImage(qrCanvas, cfg.qr.x, cfg.qr.y, cfg.qr.size, cfg.qr.size);
    }

    ctx.fillStyle = cfg.qrLabel.color;
    ctx.font = `bold ${cfg.qrLabel.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`EXPEDIENTE: ${data.hash}`, cfg.qrLabel.x, cfg.qrLabel.y);
  }

  // ==========================================================================
  // 5. RENDERIZADO DE CREDENCIAL / CARNÉ (420 x 660 px)
  // ==========================================================================
  function renderCredentialOnCanvas(canvas, data) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const cfg = LAYOUT_CONFIG.cred;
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
      ctx.fillRect(0, 0, W, 135);

      ctx.fillStyle = "#F7B500";
      ctx.fillRect(0, 135, W, 12);

      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(70, 68, 42, 0, Math.PI * 2);
      ctx.fill();
      if (logoReady && logoImageObj) {
        ctx.drawImage(logoImageObj, 35, 33, 70, 70);
      }

      ctx.textAlign = "left";
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 22px Inter, Arial, sans-serif";
      ctx.fillText("COFTAH", 128, 62);
      ctx.fillStyle = "#F7B500";
      ctx.font = "bold 18px Inter, Arial, sans-serif";
      ctx.fillText("ACREDITADOS", 128, 86);
      ctx.fillStyle = "#E0F2FE";
      ctx.font = "11px Inter, Arial, sans-serif";
      ctx.fillText("CREDENCIAL OFICIAL DE COMPETENCIA", 128, 106);

      ctx.fillStyle = theme.primary;
      ctx.fillRect(cfg.badge.x, cfg.badge.y, cfg.badge.width, cfg.badge.height);
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.font = "bold 15px Inter, Arial, sans-serif";
      ctx.fillText(theme.badge, W / 2, cfg.badge.y + 23);

      ctx.fillStyle = "#F4F7FB";
      ctx.fillRect(30, 292, W - 60, 88);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.strokeRect(30, 292, W - 60, 88);

      ctx.fillStyle = "#64748B";
      ctx.font = "bold 10px Inter, Arial, sans-serif";
      ctx.fillText("FORMACIÓN ACREDITADA:", W / 2, 312);

      ctx.fillStyle = "#64748B";
      ctx.font = "10px Inter, Arial, sans-serif";
      ctx.fillText("Escanee el QR para ver todas las formaciones y vigencia en vivo", W / 2, 604);

      ctx.fillStyle = "#062444";
      ctx.fillRect(0, H - 32, W, 32);
      ctx.fillStyle = "#F7B500";
      ctx.font = "bold 11px Inter, Arial, sans-serif";
      ctx.fillText("VALIDACIÓN ONLINE: COFTAH ACREDITADOS", W / 2, H - 12);
    }

    ctx.textAlign = "center";

    ctx.fillStyle = cfg.nombre.color;
    drawFittedText(
      ctx,
      data.nombre,
      cfg.nombre.x,
      cfg.nombre.y,
      cfg.maxTextWidth,
      cfg.nombre.maxFont,
      cfg.nombre.minFont,
      "bold"
    );

    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I.: ${data.cedula}`, cfg.cedula.x, cfg.cedula.y);

    ctx.fillStyle = cfg.formacion.color;
    drawFittedText(
      ctx,
      data.formacion,
      cfg.formacion.x,
      cfg.formacion.y,
      cfg.maxTextWidth - 16,
      cfg.formacion.maxFont,
      cfg.formacion.minFont,
      "bold"
    );

    ctx.fillStyle = cfg.fechas.color;
    ctx.font = `bold ${cfg.fechas.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Emisión: ${data.emision}  |  Vence: ${data.vencimiento || "Permanente"}`,
      cfg.fechas.x,
      cfg.fechas.y
    );

    const qrUrl = CoftahCore.buildExpedienteUrl(data.hash, data.codigo);
    const qrCanvas = renderQrToHiddenCanvas(qrUrl);
    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.drawImage(qrCanvas, cfg.qr.x, cfg.qr.y, cfg.qr.size, cfg.qr.size);
    }

    ctx.fillStyle = cfg.qrLabel.color;
    ctx.font = `bold ${cfg.qrLabel.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`EXPEDIENTE QR: ${data.hash}`, cfg.qrLabel.x, cfg.qrLabel.y);
  }

  function drawLivePreviews(sampleData) {
    const certCanvas = document.getElementById("certificate-preview-canvas");
    const credCanvas = document.getElementById("credential-preview-canvas");
    if (certCanvas) renderCertificateOnCanvas(certCanvas, sampleData);
    if (credCanvas) renderCredentialOnCanvas(credCanvas, sampleData);
  }

  // ==========================================================================
  // 6. EXPORTACIÓN 1: TODOS LOS CERTIFICADOS EN UN SOLO PDF CONSOLIDADO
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

      if (i > 0) {
        pdf.addPage([cfg.width, cfg.height], "landscape");
      }
      pdf.addImage(imgData, "JPEG", 0, 0, cfg.width, cfg.height);

      if (typeof onProgress === "function") {
        onProgress(i + 1, rows.length);
      }
      if ((i + 1) % 5 === 0) {
        await yieldToBrowser();
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    pdf.save(`COFTAH_Certificados_Consolidados_${stamp}.pdf`);
  }

  // ==========================================================================
  // 7. EXPORTACIÓN 2: CREDENCIALES INDIVIDUALES SEPARADAS EN UN ARCHIVO .ZIP
  // ==========================================================================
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
      const pdfBuffer = singlePdf.output("arraybuffer");

      const safeCedula = sanitizeFileNamePart(row.cedula);
      const safeName = sanitizeFileNamePart(row.nombre);
      const safeRole = sanitizeFileNamePart(row.perfil);
      const baseKey = `Credencial_${safeCedula}_${safeName}_${safeRole}`;

      const count = (usedNames.get(baseKey) || 0) + 1;
      usedNames.set(baseKey, count);
      const fileName = count === 1 ? `${baseKey}.pdf` : `${baseKey}_${count}.pdf`;

      zip.file(fileName, pdfBuffer);

      if (typeof onProgress === "function") {
        onProgress(i + 1, rows.length);
      }
      if ((i + 1) % 5 === 0) {
        await yieldToBrowser();
      }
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
    await Promise.all([initInstitutionalLogo(), restoreStateFromStorage()]);

    const roleSelect = document.getElementById("bg-editor-role");
    if (roleSelect) {
      roleSelect.dispatchEvent(new Event("change"));
    }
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