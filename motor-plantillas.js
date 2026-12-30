/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE PLANTILLAS, FONDOS Y EXPORTACIÓN PDF/ZIP
 * Archivo: motor-plantillas.js
 * - Capa 100% limpia sobre fondo blanco (#FFFFFF) o fondo ilustrado subido.
 * - Blindaje de fondos: si subes un fondo, se aplica a TODO el lote sin
 *   importar cuántos perfiles mezclados tenga el Excel ni el tamaño del lote.
 * - Certificado (1100 x 850 px -> Carta Horizontal 792 x 612 pt):
 *     * Encabezado tipográfico editorial: CERTIFICADO / de Asistencia +
 *       "Orgullosamente entregado a:" directamente desde código.
 *     * Bloque de texto central dinámico.
 *     * Recuadro de registro (esquina inferior izquierda).
 *     * Dos líneas de firma en el centro inferior (Director Gaspar Bertolino
 *       y Coord. Formación y Certificación).
 *     * Recuadro blanco con borde para QR + Código de Certificado adentro.
 * - Credencial (420 x 660 px -> 315 x 495 pt):
 *     * Datos dinámicos + Código de Credencial + Recuadro blanco con QR y
 *       código de expediente adentro.
 * Requiere: coftah-core.js, QRious, jsPDF, JSZip
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const STORAGE_KEY_BG = "coftah_custom_backgrounds_v1";
  const STORAGE_KEY_OVERLAY = "coftah_clean_overlay_v1";
  const STORAGE_KEY_QR_CORNER = "coftah_cert_qr_corner_v1";
  const DISPLAY_FONTS_HREF =
    "https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Playfair+Display:wght@500;600&display=swap";

  const VALID_QR_CORNERS = ["bottom-right", "top-right", "top-left", "bottom-left"];

  const MONTHS_ES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];

  // ==========================================================================
  // 1. CONFIGURACIÓN EDITABLE DE COORDENADAS
  //    Certificado Carta Horizontal (1100 x 850) y Credencial (420 x 660)
  // ==========================================================================
  const LAYOUT_CONFIG = {
    cert: {
      width: 1100,
      height: 850,
      pdfPtWidth: 792,   // 11 in * 72 pt (Carta horizontal real)
      pdfPtHeight: 612,  // 8.5 in * 72 pt
      centerX: 550,
      maxTextWidth: 840,

      // Encabezado editorial inspirado en el certificado actual
      header: {
        titleText: "CERTIFICADO",
        titleY: 180,
        titleFontSize: 54,
        titleTracking: 3.5,
        titleColor: "#1E293B",
        subtitleText: "de Asistencia",
        subtitleY: 206,
        subtitleFontSize: 21,
        subtitleColor: "#334155",
        presentedText: "Orgullosamente entregado a:",
        presentedY: 244,
        presentedFontSize: 16.5,
        presentedColor: "#334155"
      },

      // Bloque central dinámico (calibrado para 1 a 3 líneas de curso sin pisar firmas)
      nombre: { y: 294, maxFont: 34, minFont: 21, color: "#062444" },
      cedula: { y: 328, fontSize: 19.5, color: "#062444" },
      intro: { y: 362, fontSize: 17, color: "#1E293B" },
      formacion: { startY: 394, fontSize: 19, lineHeight: 24, maxLines: 3, color: "#062444" },
      horasUbicacion: { fontSize: 16, color: "#1E293B" },
      notaCredencial: { fontSize: 14.5, color: "#334155" },
      fecha: { fontSize: 16, color: "#062444" },

      // Recuadro de registro en la esquina inferior izquierda (y: 582..782)
      table: {
        x: 64,
        y: 582,
        width: 312,
        leftColRatio: 0.52,
        row1Height: 32,   // Duración + 08 horas.
        rowHeight: 21,    // 8 filas siguientes -> altura total = 200 px
        borderColor: "#1E293B",
        fillColor: "#FFFFFF",
        textColor: "#0F172A"
      },

      // Dos líneas de firma en el centro inferior (entre el recuadro y el QR)
      signatures: {
        lineY: 656,
        label1Y: 675,
        label2Y: 693,
        lineColor: "#062444",
        textColor: "#062444",
        left: {
          centerX: 512,
          lineWidth: 188,
          line1: "Director",
          line2: "Gaspar Bertolino"
        },
        right: {
          centerX: 754,
          lineWidth: 204,
          line1: "Coord. Formación",
          line2: "y Certificación"
        }
      },

      // Recuadro blanco con borde para QR + Código de Certificado adentro
      qrBox: {
        width: 148,
        height: 166,
        qrSize: 122,
        qrTopPad: 9,
        dividerOffsetY: 137,
        borderColor: "#1E293B",
        fillColor: "#FFFFFF",
        textColor: "#0F172A",
        codeMaxFont: 10,
        codeMinFont: 6.5
      },
      // Posiciones posibles del recuadro QR (bottom-right alinea en y=782 con la tabla)
      qrCorners: {
        "bottom-right": { x: 888, y: 616 },
        "top-right":    { x: 888, y: 44 },
        "top-left":     { x: 64,  y: 44 },
        "bottom-left":  { x: 64,  y: 616 }
      }
    },
    cred: {
      width: 420,
      height: 660,
      pdfPtWidth: 315,
      pdfPtHeight: 495,
      centerX: 210,
      maxTextWidth: 356,
      nombre: { y: 224, maxFont: 21, minFont: 14, color: "#062444" },
      cedula: { y: 252, fontSize: 15, color: "#0068A5" },
      codigoCred: { y: 276, fontSize: 12.5, color: "#B45309" },
      formacion: { startY: 312, fontSize: 14, lineHeight: 18.5, maxLines: 2, color: "#062444" },
      fechas: { y: 362, fontSize: 12, color: "#0F172A" },

      // Recuadro blanco con borde para QR + Expediente adentro (y: 382..580)
      qrBox: {
        x: 115,
        y: 382,
        width: 190,
        height: 198,
        qrSize: 154,
        qrTopPad: 10,
        dividerOffsetY: 171,
        borderColor: "#1E293B",
        fillColor: "#FFFFFF",
        textColor: "#0F172A",
        codeMaxFont: 10.5,
        codeMinFont: 7
      }
    }
  };

  // ==========================================================================
  // 2. CARGA AUTOMÁTICA DE FUENTES EDITORIALES (CINZEL / PLAYFAIR DISPLAY)
  // ==========================================================================
  let fontsReadyPromise = null;

  function ensureDisplayFontsLoaded() {
    if (fontsReadyPromise) return fontsReadyPromise;

    fontsReadyPromise = new Promise((resolve) => {
      try {
        if (document.head && !document.getElementById("coftah-cert-display-fonts")) {
          const link = document.createElement("link");
          link.id = "coftah-cert-display-fonts";
          link.rel = "stylesheet";
          link.href = DISPLAY_FONTS_HREF;
          document.head.appendChild(link);
        }

        if (!document.fonts || typeof document.fonts.load !== "function") {
          return resolve();
        }

        const loadAll = Promise.all([
          document.fonts.load('600 54px "Cinzel"'),
          document.fonts.load('600 21px "Playfair Display"')
        ]).catch(() => {});

        const timeout = new Promise((r) => setTimeout(r, 2000));
        Promise.race([loadAll, timeout]).then(() => resolve());
      } catch (_) {
        resolve();
      }
    });

    return fontsReadyPromise;
  }

  // Inicia la carga de las fuentes desde el arranque del script
  ensureDisplayFontsLoaded();

  // ==========================================================================
  // 3. GESTIÓN BLINDADA DE FONDOS SUBIDOS (PERSISTENCIA + FALLBACK GLOBAL)
  // ==========================================================================
  let cleanOverlayMode = true;
  let certQrCorner = "bottom-right";
  const customBackgroundDataUrls = {};
  const customBackgroundImages = {};
  const lastUploadedBgKey = { cert: "", cred: "" };
  let storageReadyPromise = null;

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

  function isLoadedImage(img) {
    return Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
  }

  function loadImageFromSrc(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      if (!String(src).startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function optimizeBackgroundForStorage(img, docType, originalDataUrl) {
    try {
      const targetW = docType === "cert" ? 1650 : 840;
      const targetH = docType === "cert" ? 1275 : 1320;
      const needsResize =
        img.naturalWidth > targetW ||
        img.naturalHeight > targetH ||
        String(originalDataUrl || "").length > 450000;

      if (!needsResize) return originalDataUrl;

      const c = document.createElement("canvas");
      c.width = targetW;
      c.height = targetH;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const compressed = c.toDataURL("image/jpeg", 0.91);
      c.width = 0;
      c.height = 0;
      return compressed;
    } catch (_) {
      return originalDataUrl;
    }
  }

  function persistBackgroundsToStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(customBackgroundDataUrls));
    } catch (_) {
      console.warn("[COFTAH TEMPLATES] localStorage lleno; fondo mantenido activo en memoria.");
    }
  }

  async function restoreStateFromStorage() {
    try {
      const savedCorner = window.localStorage.getItem(STORAGE_KEY_QR_CORNER);
      if (savedCorner && VALID_QR_CORNERS.includes(savedCorner)) {
        certQrCorner = savedCorner;
      }

      const savedBgs = window.localStorage.getItem(STORAGE_KEY_BG);
      if (savedBgs) {
        const parsed = JSON.parse(savedBgs);
        for (const [key, dataUrl] of Object.entries(parsed || {})) {
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
            customBackgroundDataUrls[key] = dataUrl;
            const img = await loadImageFromSrc(dataUrl);
            if (isLoadedImage(img)) {
              customBackgroundImages[key] = img;
              if (key.endsWith("::cert")) lastUploadedBgKey.cert = key;
              if (key.endsWith("::cred")) lastUploadedBgKey.cred = key;
            }
          }
        }
      }
    } catch (_) {}
  }

  async function ensureBackgroundsReady() {
    if (storageReadyPromise) {
      await storageReadyPromise;
    }
    for (const [key, dataUrl] of Object.entries(customBackgroundDataUrls)) {
      if (!isLoadedImage(customBackgroundImages[key]) && typeof dataUrl === "string") {
        const img = await loadImageFromSrc(dataUrl);
        if (isLoadedImage(img)) {
          customBackgroundImages[key] = img;
        }
      }
    }
  }

  async function setCustomBackground(role, docType, dataUrl) {
    const key = makeBgKey(role, docType);
    const rawImg = await loadImageFromSrc(dataUrl);
    if (!isLoadedImage(rawImg)) {
      return false;
    }

    const storedUrl = optimizeBackgroundForStorage(rawImg, docType, dataUrl);
    const finalImg = storedUrl === dataUrl ? rawImg : (await loadImageFromSrc(storedUrl)) || rawImg;

    customBackgroundDataUrls[key] = storedUrl;
    customBackgroundImages[key] = finalImg;
    lastUploadedBgKey[docType] = key;
    persistBackgroundsToStorage();
    return true;
  }

  function clearCustomBackground(role, docType) {
    const key = makeBgKey(role, docType);
    const suffix = `::${docType}`;

    if (customBackgroundImages[key] || customBackgroundDataUrls[key]) {
      delete customBackgroundDataUrls[key];
      delete customBackgroundImages[key];
    } else {
      Object.keys(customBackgroundDataUrls).forEach((k) => {
        if (k.endsWith(suffix)) {
          delete customBackgroundDataUrls[k];
          delete customBackgroundImages[k];
        }
      });
    }

    if (lastUploadedBgKey[docType] === key || !customBackgroundImages[lastUploadedBgKey[docType]]) {
      const remaining = Object.keys(customBackgroundImages).find((k) => k.endsWith(suffix));
      lastUploadedBgKey[docType] = remaining || "";
    }

    persistBackgroundsToStorage();
  }

  function getCustomBackgroundImage(role, docType) {
    const exactKey = makeBgKey(role, docType);
    if (isLoadedImage(customBackgroundImages[exactKey])) {
      return customBackgroundImages[exactKey];
    }

    const lastKey = lastUploadedBgKey[docType];
    if (lastKey && isLoadedImage(customBackgroundImages[lastKey])) {
      return customBackgroundImages[lastKey];
    }

    const editorRoleEl = document.getElementById("bg-editor-role");
    if (editorRoleEl && editorRoleEl.value) {
      const editorKey = makeBgKey(editorRoleEl.value, docType);
      if (isLoadedImage(customBackgroundImages[editorKey])) {
        return customBackgroundImages[editorKey];
      }
    }

    const suffix = `::${docType}`;
    for (const [k, img] of Object.entries(customBackgroundImages)) {
      if (k.endsWith(suffix) && isLoadedImage(img)) {
        return img;
      }
    }

    return null;
  }

  function hasCustomBackground(role, docType) {
    return Boolean(getCustomBackgroundImage(role, docType));
  }

  function setCleanOverlayMode(enabled) {
    cleanOverlayMode = Boolean(enabled);
    try {
      window.localStorage.setItem(STORAGE_KEY_OVERLAY, "true");
    } catch (_) {}
  }

  function getCleanOverlayMode() {
    return true;
  }

  function setCertQrCorner(corner) {
    if (!VALID_QR_CORNERS.includes(corner)) return certQrCorner;
    certQrCorner = corner;
    try {
      window.localStorage.setItem(STORAGE_KEY_QR_CORNER, certQrCorner);
    } catch (_) {}
    return certQrCorner;
  }

  function getCertQrCorner() {
    return certQrCorner;
  }

  // ==========================================================================
  // 4. HELPERS DE FECHA (SIN DESFASE UTC) Y DIBUJO DE TEXTO
  // ==========================================================================
  function parseDatePartsSafe(dateVal) {
    if (!dateVal) return null;

    if (dateVal instanceof Date && !Number.isNaN(dateVal.getTime())) {
      return {
        year: dateVal.getFullYear(),
        month: dateVal.getMonth() + 1,
        day: dateVal.getDate()
      };
    }

    const s = String(dateVal).trim();
    if (!s) return null;

    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
    }

    const lat = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (lat) {
      return { year: Number(lat[3]), month: Number(lat[2]), day: Number(lat[1]) };
    }

    if (window.CoftahCore && typeof CoftahCore.parseFlexibleDate === "function") {
      const d = CoftahCore.parseFlexibleDate(s);
      if (d && !Number.isNaN(d.getTime())) {
        return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
      }
    }
    return null;
  }

  function formatLongDateES(dateVal) {
    const p = parseDatePartsSafe(dateVal);
    if (!p) return String(dateVal || "").trim();
    const dd = String(p.day).padStart(2, "0");
    const monthName = MONTHS_ES[p.month - 1] || "";
    return `${dd} de ${monthName} de ${p.year}`;
  }

  function formatShortDateES(dateVal) {
    const p = parseDatePartsSafe(dateVal);
    if (!p) return String(dateVal || "").trim() || "-";
    const dd = String(p.day).padStart(2, "0");
    const mm = String(p.month).padStart(2, "0");
    return `${dd}/${mm}/${p.year}`;
  }

  function formatCedulaVisual(cedulaRaw) {
    const clean = String(cedulaRaw || "").trim().toUpperCase();
    const match = clean.match(/^([VEJP])[-.\s]*(\d+)$/);
    if (!match) return clean;
    const digits = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${match[1]}.-${digits}`;
  }

  function drawTrackedCenteredText(ctx, text, centerX, y, tracking) {
    const chars = Array.from(String(text || ""));
    if (chars.length === 0) return { leftX: centerX, rightX: centerX, totalWidth: 0 };

    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalWidth =
      widths.reduce((sum, w) => sum + w, 0) + tracking * Math.max(0, chars.length - 1);
    const leftX = centerX - totalWidth / 2;

    ctx.save();
    ctx.textAlign = "left";
    let x = leftX;
    for (let i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], x, y);
      x += widths[i] + tracking;
    }
    ctx.restore();

    return { leftX, rightX: leftX + totalWidth, totalWidth };
  }

  function drawFittedText(ctx, text, x, y, maxWidth, maxFontSize, minFontSize, weight = "bold") {
    const safeText = String(text ?? "").trim();
    let size = maxFontSize;
    ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`;
    while (ctx.measureText(safeText).width > maxWidth && size > minFontSize) {
      size -= 0.5;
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
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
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
        Math.max(10, fontSize - 4),
        weight
      );
    });
    return Math.max(1, rendered.length);
  }

  function buildQrUrlSafe(hash, certCode) {
    if (window.CoftahCore && typeof CoftahCore.buildExpedienteUrl === "function") {
      return CoftahCore.buildExpedienteUrl(hash, certCode);
    }
    const base = window.location ? window.location.origin : "https://coftah-acreditados.vercel.app";
    return `${base}/expediente.html?exp=${encodeURIComponent(hash || "")}`;
  }

  let fallbackQrCanvas = null;

  function renderQrCanvas(urlText) {
    if (!window.QRious) return null;
    let qrCanvas = document.getElementById("hidden-qr-canvas");
    if (!qrCanvas) {
      if (!fallbackQrCanvas) fallbackQrCanvas = document.createElement("canvas");
      qrCanvas = fallbackQrCanvas;
    }
    new window.QRious({
      element: qrCanvas,
      value: String(urlText || "https://coftah-acreditados.vercel.app"),
      size: 260,
      background: "#FFFFFF",
      foreground: "#062444",
      level: "H"
    });
    return qrCanvas;
  }

  // ==========================================================================
  // 5. BLOQUES DEL CERTIFICADO: ENCABEZADO, RECUADRO, FIRMAS Y RECUADRO QR
  // ==========================================================================
  function drawCertificateHeader(ctx) {
    const cfg = LAYOUT_CONFIG.cert;
    const h = cfg.header;
    const cx = cfg.centerX;

    ctx.save();
    ctx.textBaseline = "alphabetic";

    // Título principal: CERTIFICADO (tipografía serif clásica elegante)
    ctx.fillStyle = h.titleColor;
    ctx.font = `600 ${h.titleFontSize}px "Cinzel", "Playfair Display", Georgia, "Times New Roman", serif`;
    const bounds = drawTrackedCenteredText(ctx, h.titleText, cx, h.titleY, h.titleTracking);

    // Subtítulo alineado a la derecha bajo CERTIFICADO: de Asistencia
    ctx.fillStyle = h.subtitleColor;
    ctx.textAlign = "right";
    ctx.font = `600 ${h.subtitleFontSize}px "Playfair Display", Georgia, "Times New Roman", serif`;
    ctx.fillText(h.subtitleText, bounds.rightX, h.subtitleY);

    // Frase introductoria centrada sobre el nombre del participante
    ctx.fillStyle = h.presentedColor;
    ctx.textAlign = "center";
    ctx.font = `500 ${h.presentedFontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(h.presentedText, cx, h.presentedY);

    ctx.restore();
  }

  function drawRegistrationTable(ctx, data) {
    const t = LAYOUT_CONFIG.cert.table;
    const totalHeight = t.row1Height + t.rowHeight * 8;
    const leftW = Math.round(t.width * t.leftColRatio);
    const rightW = t.width - leftW;
    const splitX = t.x + leftW;
    const leftCenterX = t.x + leftW / 2;
    const rightCenterX = splitX + rightW / 2;
    const fullCenterX = t.x + t.width / 2;

    const horasNum = Math.max(1, parseInt(String(data.horas ?? 8), 10) || 8);
    const horasText = `${String(horasNum).padStart(2, "0")} horas.`;
    const fechaInicioStr = formatShortDateES(
      data.fecha_inicio_iso || data.fecha_inicio || data.fecha_emision_iso || data.emision
    );
    const fechaCulmStr = formatShortDateES(
      data.fecha_culminacion_iso || data.fecha_culminacion || data.fecha_emision_iso || data.emision
    );
    const codigoCurso = String(data.codigo_curso || "-").trim() || "-";
    const numeroLibro = String(data.numero_libro || "-").trim() || "-";
    const certCode = String(data.codigo || data.id_certificado || "CERT-PENDIENTE").trim();
    const numeroFolio = String(data.numero_folio || "-").trim() || "-";
    const facilitador = String(data.facilitador || "-").trim() || "-";

    ctx.save();

    ctx.fillStyle = t.fillColor;
    ctx.fillRect(t.x, t.y, t.width, totalHeight);

    ctx.strokeStyle = t.borderColor;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(t.x, t.y, t.width, totalHeight);

    const rowY = [t.y, t.y + t.row1Height];
    for (let i = 1; i <= 8; i++) {
      rowY.push(t.y + t.row1Height + t.rowHeight * i);
    }

    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < rowY.length - 1; i++) {
      ctx.moveTo(t.x, rowY[i]);
      ctx.lineTo(t.x + t.width, rowY[i]);
    }
    ctx.moveTo(splitX, rowY[1]);
    ctx.lineTo(splitX, rowY[3]);
    ctx.moveTo(splitX, rowY[4]);
    ctx.lineTo(splitX, rowY[9]);
    ctx.stroke();

    ctx.fillStyle = t.textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.font = "bold 11px Inter, Arial, sans-serif";
    ctx.fillText("Duración:", fullCenterX, rowY[0] + 10.5);
    ctx.font = "500 11px Inter, Arial, sans-serif";
    ctx.fillText(horasText, fullCenterX, rowY[0] + 23.5);

    const midY = (idx) => (rowY[idx] + rowY[idx + 1]) / 2 + 0.5;
    const padL = leftW - 12;
    const padR = rightW - 12;

    drawFittedText(ctx, "Fecha de Inicio", leftCenterX, midY(1), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Fecha de Culminación", rightCenterX, midY(1), padR, 10.5, 8.5, "bold");

    drawFittedText(ctx, fechaInicioStr, leftCenterX, midY(2), padL, 10.5, 8.5, "500");
    drawFittedText(ctx, fechaCulmStr, rightCenterX, midY(2), padR, 10.5, 8.5, "500");

    drawFittedText(ctx, "Registro", fullCenterX, midY(3), t.width - 16, 11, 9, "bold");

    drawFittedText(ctx, "Código", leftCenterX, midY(4), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Libro No.", rightCenterX, midY(4), padR, 10.5, 8.5, "bold");

    drawFittedText(ctx, codigoCurso, leftCenterX, midY(5), padL, 10.5, 8, "500");
    drawFittedText(ctx, numeroLibro, rightCenterX, midY(5), padR, 10.5, 8, "500");

    drawFittedText(ctx, "Certificado", leftCenterX, midY(6), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Folio No.", rightCenterX, midY(6), padR, 10.5, 8.5, "bold");

    drawFittedText(ctx, certCode, leftCenterX, midY(7), padL, 10, 7.5, "500");
    drawFittedText(ctx, numeroFolio, rightCenterX, midY(7), padR, 10.5, 8, "500");

    drawFittedText(ctx, "Facilitador", leftCenterX, midY(8), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, facilitador, rightCenterX, midY(8), padR, 10, 7.5, "500");

    ctx.restore();
  }

  function drawSignatureBlocks(ctx) {
    const s = LAYOUT_CONFIG.cert.signatures;
    const blocks = [s.left, s.right];

    ctx.save();
    ctx.strokeStyle = s.lineColor;
    ctx.fillStyle = s.textColor;
    ctx.lineWidth = 1.4;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    blocks.forEach((b) => {
      const half = b.lineWidth / 2;
      ctx.beginPath();
      ctx.moveTo(b.centerX - half, s.lineY);
      ctx.lineTo(b.centerX + half, s.lineY);
      ctx.stroke();

      drawFittedText(ctx, b.line1, b.centerX, s.label1Y, b.lineWidth + 16, 13.5, 10, "bold");
      drawFittedText(ctx, b.line2, b.centerX, s.label2Y, b.lineWidth + 16, 13.5, 10, "bold");
    });

    ctx.restore();
  }

  function drawFramedQrBox(ctx, boxX, boxY, boxCfg, qrCanvas, footerText) {
    ctx.save();

    ctx.fillStyle = boxCfg.fillColor;
    ctx.fillRect(boxX, boxY, boxCfg.width, boxCfg.height);

    ctx.strokeStyle = boxCfg.borderColor;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(boxX, boxY, boxCfg.width, boxCfg.height);

    if (qrCanvas) {
      const qrX = boxX + Math.round((boxCfg.width - boxCfg.qrSize) / 2);
      const qrY = boxY + boxCfg.qrTopPad;
      ctx.drawImage(qrCanvas, qrX, qrY, boxCfg.qrSize, boxCfg.qrSize);
    }

    const divY = boxY + boxCfg.dividerOffsetY;
    ctx.strokeStyle = boxCfg.borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(boxX, divY);
    ctx.lineTo(boxX + boxCfg.width, divY);
    ctx.stroke();

    const stripMidY = divY + (boxCfg.height - boxCfg.dividerOffsetY) / 2 + 0.5;
    ctx.fillStyle = boxCfg.textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    drawFittedText(
      ctx,
      footerText,
      boxX + boxCfg.width / 2,
      stripMidY,
      boxCfg.width - 12,
      boxCfg.codeMaxFont,
      boxCfg.codeMinFont,
      "bold"
    );

    ctx.restore();
  }

  // ==========================================================================
  // 6. RENDERIZADO DE CERTIFICADO HORIZONTAL (1100 x 850 px)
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
    const activeBg = getCustomBackgroundImage(data.perfil, "cert");

    // 1. Fondo blanco puro + fondo ilustrado subido (si existe)
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    if (isLoadedImage(activeBg)) {
      ctx.drawImage(activeBg, 0, 0, W, H);
    }

    // 2. Encabezado tipográfico: CERTIFICADO / de Asistencia / Orgullosamente entregado a:
    drawCertificateHeader(ctx);

    // 3. Bloque de texto central dinámico
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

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

    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I: ${formatCedulaVisual(data.cedula)}`, cx, cfg.cedula.y);

    ctx.fillStyle = cfg.intro.color;
    ctx.font = `500 ${cfg.intro.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText("Por haber culminado la Acción de Formación", cx, cfg.intro.y);

    ctx.fillStyle = cfg.formacion.color;
    const quotedCourse = `"${String(data.formacion || "").trim().toUpperCase()}"`;
    const linesUsed = drawWrappedText(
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

    const spacingAfterCourse = linesUsed >= 3 ? 4 : 8;
    const lineStep = linesUsed >= 3 ? 26 : 28;
    let cursorY = cfg.formacion.startY + linesUsed * cfg.formacion.lineHeight + spacingAfterCourse;

    const horasNum = Math.max(1, parseInt(String(data.horas ?? 8), 10) || 8);
    const horasStr = String(horasNum).padStart(2, "0");
    const ubicacionStr = String(data.ubicacion || "").trim();
    const horasLine = ubicacionStr
      ? `(${horasStr} horas) en la ciudad de ${ubicacionStr}.`
      : `(${horasStr} horas académicas).`;

    ctx.fillStyle = cfg.horasUbicacion.color;
    drawFittedText(
      ctx,
      horasLine,
      cx,
      cursorY,
      cfg.maxTextWidth,
      cfg.horasUbicacion.fontSize,
      13,
      "500"
    );

    cursorY += lineStep;

    ctx.fillStyle = cfg.notaCredencial.color;
    ctx.font = `500 ${cfg.notaCredencial.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      "Este certificado viene acompañado con una Credencial de Aprobación.",
      cx,
      cursorY
    );

    cursorY += lineStep;

    ctx.fillStyle = cfg.fecha.color;
    ctx.font = `bold ${cfg.fecha.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Fecha: ${formatLongDateES(data.fecha_emision_iso || data.emision)}.`,
      cx,
      cursorY
    );

    // 4. Recuadro de registro (esquina inferior izquierda)
    drawRegistrationTable(ctx, data);

    // 5. Dos líneas de firma (centro inferior, entre el recuadro y el QR)
    drawSignatureBlocks(ctx);

    // 6. Recuadro blanco con QR + Código de Certificado adentro
    const certCode = String(data.codigo || data.id_certificado || "CERT-PENDIENTE").trim();
    const cornerPos = cfg.qrCorners[certQrCorner] || cfg.qrCorners["bottom-right"];
    const qrUrl = buildQrUrlSafe(data.hash, certCode);
    const qrCanvas = renderQrCanvas(qrUrl);

    drawFramedQrBox(ctx, cornerPos.x, cornerPos.y, cfg.qrBox, qrCanvas, `CÓD: ${certCode}`);
  }

  // ==========================================================================
  // 7. RENDERIZADO DE CREDENCIAL VERTICAL (420 x 660 px)
  // ==========================================================================
  function renderCredentialOnCanvas(canvas, data) {
    if (!canvas) return;
    const cfg = LAYOUT_CONFIG.cred;
    if (canvas.width !== cfg.width) canvas.width = cfg.width;
    if (canvas.height !== cfg.height) canvas.height = cfg.height;

    const ctx = canvas.getContext("2d");
    const W = cfg.width;
    const H = cfg.height;
    const cx = cfg.centerX;
    const customBg = getCustomBackgroundImage(data.perfil, "cred");

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    if (isLoadedImage(customBg)) {
      ctx.drawImage(customBg, 0, 0, W, H);
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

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

    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I.: ${formatCedulaVisual(data.cedula)}`, cx, cfg.cedula.y);

    const credCode = String(data.codigo_credencial || "").trim() || "CRED-PENDIENTE";
    ctx.fillStyle = cfg.codigoCred.color;
    drawFittedText(
      ctx,
      `CÓD. CREDENCIAL: ${credCode}`,
      cx,
      cfg.codigoCred.y,
      cfg.maxTextWidth,
      cfg.codigoCred.fontSize,
      9.5,
      "bold"
    );

    ctx.fillStyle = cfg.formacion.color;
    drawWrappedText(
      ctx,
      String(data.formacion || "").trim(),
      cx,
      cfg.formacion.startY,
      cfg.maxTextWidth - 10,
      cfg.formacion.fontSize,
      cfg.formacion.lineHeight,
      cfg.formacion.maxLines,
      "bold"
    );

    const emisionStr = formatShortDateES(data.fecha_emision_iso || data.emision);
    const venceRaw = data.fecha_vencimiento_iso || data.vencimiento;
    const venceStr = venceRaw && String(venceRaw).toLowerCase() !== "permanente"
      ? formatShortDateES(venceRaw)
      : "Permanente";

    ctx.fillStyle = cfg.fechas.color;
    drawFittedText(
      ctx,
      `Emisión: ${emisionStr}  |  Vence: ${venceStr}`,
      cx,
      cfg.fechas.y,
      cfg.maxTextWidth,
      cfg.fechas.fontSize,
      9.5,
      "bold"
    );

    const qrUrl = buildQrUrlSafe(data.hash, data.codigo);
    const qrCanvas = renderQrCanvas(qrUrl);
    drawFramedQrBox(
      ctx,
      cfg.qrBox.x,
      cfg.qrBox.y,
      cfg.qrBox,
      qrCanvas,
      `EXPEDIENTE: ${data.hash || "PENDIENTE"}`
    );
  }

  function drawLivePreviews(sampleData) {
    const certCanvas = document.getElementById("certificate-preview-canvas");
    const credCanvas = document.getElementById("credential-preview-canvas");
    if (certCanvas) {
      certCanvas.style.width = "100%";
      certCanvas.style.height = "auto";
      renderCertificateOnCanvas(certCanvas, sampleData);
    }
    if (credCanvas) {
      renderCredentialOnCanvas(credCanvas, sampleData);
    }
  }

  // ==========================================================================
  // 8. EXPORTACIONES PDF CONSOLIDADO (CARTA HORIZONTAL) Y ZIP DE CREDENCIALES
  // ==========================================================================
  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function resolveJsPDF() {
    if (window.jspdf && typeof window.jspdf.jsPDF === "function") {
      return window.jspdf.jsPDF;
    }
    if (typeof window.jsPDF === "function") {
      return window.jsPDF;
    }
    throw new Error("La librería jsPDF no cargó correctamente. Recargue la página.");
  }

  async function exportConsolidatedCertificatesPDF(rows, onProgress) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error("No hay registros procesados para generar certificados.");
    }

    await Promise.all([ensureBackgroundsReady(), ensureDisplayFontsLoaded()]);

    const JsPDF = resolveJsPDF();
    const cfg = LAYOUT_CONFIG.cert;
    const pdf = new JsPDF({
      orientation: "landscape",
      unit: "pt",
      format: [cfg.pdfPtWidth, cfg.pdfPtHeight],
      compress: true
    });

    const offscreen = document.createElement("canvas");
    offscreen.width = cfg.width;
    offscreen.height = cfg.height;

    try {
      for (let i = 0; i < rows.length; i++) {
        renderCertificateOnCanvas(offscreen, rows[i]);
        const imgData = offscreen.toDataURL("image/jpeg", 0.94);
        if (i > 0) {
          pdf.addPage([cfg.pdfPtWidth, cfg.pdfPtHeight], "landscape");
        }
        pdf.addImage(imgData, "JPEG", 0, 0, cfg.pdfPtWidth, cfg.pdfPtHeight, undefined, "FAST");

        if (typeof onProgress === "function") onProgress(i + 1, rows.length);
        if ((i + 1) % 4 === 0) await yieldToBrowser();
      }

      const stamp = new Date().toISOString().slice(0, 10);
      pdf.save(`COFTAH_Certificados_Consolidados_${stamp}.pdf`);
    } finally {
      offscreen.width = 0;
      offscreen.height = 0;
    }
  }

  function sanitizeFileNamePart(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  async function exportIndividualCredentialsZIP(rows, onProgress) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error("No hay registros procesados para generar credenciales.");
    }
    if (!window.JSZip) {
      throw new Error("La librería JSZip no cargó correctamente. Recargue la página.");
    }

    await ensureBackgroundsReady();

    const JsPDF = resolveJsPDF();
    const zip = new window.JSZip();
    const cfg = LAYOUT_CONFIG.cred;
    const offscreen = document.createElement("canvas");
    offscreen.width = cfg.width;
    offscreen.height = cfg.height;
    const usedNames = new Map();

    try {
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        renderCredentialOnCanvas(offscreen, row);
        const imgData = offscreen.toDataURL("image/jpeg", 0.94);

        const singlePdf = new JsPDF({
          orientation: "portrait",
          unit: "pt",
          format: [cfg.pdfPtWidth, cfg.pdfPtHeight],
          compress: true
        });
        singlePdf.addImage(imgData, "JPEG", 0, 0, cfg.pdfPtWidth, cfg.pdfPtHeight, undefined, "FAST");

        const safeCedula = sanitizeFileNamePart(row.cedula);
        const safeName = sanitizeFileNamePart(row.nombre);
        const safeCred = sanitizeFileNamePart(row.codigo_credencial || row.perfil);
        const baseKey = `Credencial_${safeCedula}_${safeName}_${safeCred}`;
        const count = (usedNames.get(baseKey) || 0) + 1;
        usedNames.set(baseKey, count);
        const fileName = count === 1 ? `${baseKey}.pdf` : `${baseKey}_${count}.pdf`;

        zip.file(fileName, singlePdf.output("arraybuffer"));

        if (typeof onProgress === "function") onProgress(i + 1, rows.length);
        if ((i + 1) % 4 === 0) await yieldToBrowser();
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
    } finally {
      offscreen.width = 0;
      offscreen.height = 0;
    }
  }

  window.addEventListener("DOMContentLoaded", async () => {
    storageReadyPromise = restoreStateFromStorage();
    await Promise.all([storageReadyPromise, ensureDisplayFontsLoaded()]);
    const cornerSelect = document.getElementById("qr-corner-select");
    if (cornerSelect) cornerSelect.value = certQrCorner;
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
    setCertQrCorner,
    getCertQrCorner,
    setQrCorner: setCertQrCorner,
    getQrCorner: getCertQrCorner,
    exportConsolidatedCertificatesPDF,
    exportIndividualCredentialsZIP
  };
})(window, document);
