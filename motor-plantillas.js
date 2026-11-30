/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE PLANTILLAS, FONDOS Y EXPORTACIÓN PDF/ZIP
 * Archivo: motor-plantillas.js
 * Certificado: Formato Carta VERTICAL (850 x 1100 px) calibrado al formato COFTAH.
 * Credencial:  Formato Carné VERTICAL (420 x 660 px) con Código de Credencial.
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
  // 1. COORDENADAS EDITABLES (CARTA VERTICAL 850x1100 Y CREDENCIAL 420x660)
  // ==========================================================================
  const LAYOUT_CONFIG = {
    cert: {
      width: 850,
      height: 1100,
      maxTextWidth: 680,
      centerX: 425,
      // Bloque central dinámico (respeta cabecera superior y firmas/sello inferiores)
      nombre: { y: 375, maxFont: 34, minFont: 20, color: "#062444" },
      cedula: { y: 416, fontSize: 21, color: "#062444" },
      intro: { y: 462, fontSize: 18, color: "#1E293B" },
      formacion: { startY: 502, fontSize: 20, lineHeight: 28, maxLines: 4, color: "#062444" },
      horasUbicacion: { fontSize: 17, lineHeight: 24, maxLines: 2, color: "#1E293B" },
      notaCredencial: { fontSize: 15, color: "#334155" },
      fecha: { fontSize: 17, color: "#062444" },
      // Código QR + Código de Certificado en esquina superior derecha (zona limpia)
      qr: { x: 702, y: 42, size: 104 },
      codigoCert: { x: 754, y: 162, fontSize: 10, color: "#062444" }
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
          lines.push(words.slice(i).join(" "));
          currentLine = "";
          break;
        }
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) lines.push(currentLine);

    const rendered = lines.slice(0, maxLines);
    rendered.forEach((line, idx) => {
      drawFittedText(
        ctx,
        line,
        x,
        startY + idx * lineHeight,
        maxWidth,
        fontSize,
        Math.max(12, fontSize - 4),
        weight
      );
    });
    return rendered.length;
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
  // 4. RENDERIZADO DE CERTIFICADO VERTICAL (850 x 1100 px)
  // ==========================================================================
  function renderCertificateOnCanvas(canvas, data) {
    if (!canvas) return;
    const cfg = LAYOUT_CONFIG.cert;
    if (canvas.width !== cfg.width) canvas.width = cfg.width;
    if (canvas.height !== cfg.height) canvas.height = cfg.height;

    const ctx = canvas.getContext("2d");
    const W = cfg.width;
    const H = cfg.height;
    const cx = cfg.centerX;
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

    // Respaldo institucional vertical solo si aún no está cargado fondo-certificado.png
    if (!useCleanOverlay) {
      ctx.fillStyle = "#062444";
      ctx.fillRect(0, 0, W, 26);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(0, 26, W, 8);
      ctx.strokeStyle = "#0068A5";
      ctx.lineWidth = 3;
      ctx.strokeRect(26, 48, W - 52, H - 76);

      if (logoReady && logoImageObj) ctx.drawImage(logoImageObj, 54, 68, 92, 92);

      ctx.textAlign = "center";
      ctx.fillStyle = "#062444";
      ctx.font = "bold 40px Inter, Arial, sans-serif";
      ctx.fillText("CERTIFICADO", cx, 190);
      ctx.fillStyle = "#0068A5";
      ctx.font = "600 24px Inter, Arial, sans-serif";
      ctx.fillText("de Asistencia", cx, 228);
      ctx.fillStyle = "#475569";
      ctx.font = "18px Inter, Arial, sans-serif";
      ctx.fillText("Orgullosamente entregado a:", cx, 310);

      // Guías de firmas base
      ctx.strokeStyle = "#94A3B8";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(95, 865);
      ctx.lineTo(315, 865);
      ctx.moveTo(535, 865);
      ctx.lineTo(755, 865);
      ctx.stroke();

      ctx.fillStyle = "#062444";
      ctx.font = "bold 14px Inter, Arial, sans-serif";
      ctx.fillText("Director", 205, 888);
      ctx.fillText("Gaspar Bertolino", 205, 908);
      ctx.fillText("Coord. Formación y Certificación", 645, 888);

      ctx.fillStyle = "#64748B";
      ctx.font = "12px Inter, Arial, sans-serif";
      ctx.fillText("RIF J-29507580-4  |  www.coftah.com  |  www.coftah-elearning.com", cx, 1035);
    }

    // --- BLOQUE CENTRAL DINÁMICO (FLUJO VERTICAL SIN SUPERPOSICIONES) ---
    ctx.textAlign = "center";

    // 1. Nombre completo en mayúsculas
    ctx.fillStyle = cfg.nombre.color;
    drawFittedText(
      ctx,
      String(data.nombre || "").toUpperCase(),
      cx,
      cfg.nombre.y,
      cfg.maxTextWidth,
      cfg.nombre.maxFont,
      cfg.nombre.minFont,
      "bold"
    );

    // 2. Cédula formateada (C.I: V.-16.251.498)
    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I: ${formatCedulaVisual(data.cedula)}`, cx, cfg.cedula.y);

    // 3. Frase introductoria
    ctx.fillStyle = cfg.intro.color;
    ctx.font = `500 ${cfg.intro.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText("Por haber culminado la Acción de Formación", cx, cfg.intro.y);

    // 4. Nombre de la formación entre comillas (multilínea automático)
    ctx.fillStyle = cfg.formacion.color;
    const quotedCourse = `"${String(data.formacion || "").trim().toUpperCase()}"`;
    const courseLines = drawWrappedText(
      ctx,
      quotedCourse,
      cx,
      cfg.formacion.startY,
      cfg.maxTextWidth,
      cfg.formacion.fontSize,
      cfg.formacion.lineHeight,
      cfg.formacion.maxLines,
      "bold"
    );

    let cursorY = cfg.formacion.startY + courseLines * cfg.formacion.lineHeight + 14;

    // 5. Horas y ciudad/estado (se ajusta a 1 o 2 líneas automáticamente)
    const horasStr = String(data.horas || 8).padStart(2, "0");
    const ubicacionStr = String(data.ubicacion || "").trim();
    const horasLine = ubicacionStr
      ? `(${horasStr} horas) en la ciudad de ${ubicacionStr}.`
      : `(${horasStr} horas académicas).`;

    ctx.fillStyle = cfg.horasUbicacion.color;
    const horasLines = drawWrappedText(
      ctx,
      horasLine,
      cx,
      cursorY,
      cfg.maxTextWidth - 60,
      cfg.horasUbicacion.fontSize,
      cfg.horasUbicacion.lineHeight,
      cfg.horasUbicacion.maxLines,
      "600"
    );

    cursorY += horasLines * cfg.horasUbicacion.lineHeight + 16;

    // 6. Nota de credencial de aprobación
    ctx.fillStyle = cfg.notaCredencial.color;
    ctx.font = `500 ${cfg.notaCredencial.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      "Este certificado viene acompañado con una Credencial de Aprobación.",
      cx,
      cursorY
    );

    cursorY += 34;

    // 7. Fecha en español
    ctx.fillStyle = cfg.fecha.color;
    ctx.font = `bold ${cfg.fecha.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Fecha: ${formatLongDateES(data.fecha_emision_iso || data.emision)}.`,
      cx,
      cursorY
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
  // 5. RENDERIZADO DE CREDENCIAL / CARNÉ VERTICAL (420 x 660 px)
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
    ctx.fillText(`C.I.: ${formatCedulaVisual(data.cedula)}`, cfg.cedula.x, cfg.cedula.y);

    // Código de Credencial dedicado
    const credCode = data.codigo_credencial || data.codigo || "CRED-PENDIENTE";
    ctx.fillStyle = cfg.codigoCred.color;
    ctx.font = `bold ${cfg.codigoCred.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`CÓD. CREDENCIAL: ${credCode}`, cfg.codigoCred.x, cfg.codigoCred.y);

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
    ctx.fillText(`EXPEDIENTE: ${data.hash}`, cfg.qrLabel.x, cfg.qrLabel.y);
  }

  function drawLivePreviews(sampleData) {
    const certCanvas = document.getElementById("certificate-preview-canvas");
    const credCanvas = document.getElementById("credential-preview-canvas");
    if (certCanvas) {
      certCanvas.style.maxHeight = "520px";
      certCanvas.style.width = "auto";
      certCanvas.style.margin = "0 auto";
      renderCertificateOnCanvas(certCanvas, sampleData);
    }
    if (credCanvas) {
      renderCredentialOnCanvas(credCanvas, sampleData);
    }
  }

  // ==========================================================================
  // 6. EXPORTACIONES PDF CONSOLIDADO (VERTICAL) Y ZIP DE CREDENCIALES
  // ==========================================================================
  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function exportConsolidatedCertificatesPDF(rows, onProgress) {
    const { jsPDF } = window.jspdf;
    const cfg = LAYOUT_CONFIG.cert;
    const pdf = new jsPDF({
      orientation: "portrait",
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
      if (i > 0) pdf.addPage([cfg.width, cfg.height], "portrait");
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
