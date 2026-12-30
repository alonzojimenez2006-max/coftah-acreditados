/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE PLANTILLAS, FONDOS Y EXPORTACIÓN PDF/ZIP
 * Archivo: motor-plantillas.js
 * - Capa 100% limpia sobre fondo blanco (#FFFFFF) o fondo subido por el usuario.
 * - Certificado: Carta Horizontal (1100 x 850 px -> PDF 792 x 612 pt exacto)
 *   con texto central, recuadro de registro inferior izquierdo y QR configurable.
 * - Credencial:  Vertical (420 x 660 px -> PDF 315 x 495 pt) con Código de Credencial.
 * Requiere: coftah-core.js, QRious, jsPDF, JSZip
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const STORAGE_KEY_BG = "coftah_custom_backgrounds_v1";
  const STORAGE_KEY_OVERLAY = "coftah_clean_overlay_v1";
  const STORAGE_KEY_QR_CORNER = "coftah_cert_qr_corner_v1";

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
      maxTextWidth: 860,

      // Bloque central dinámico (deja libre cabecera/logo arriba y firmas/pie abajo)
      nombre: { y: 306, maxFont: 36, minFont: 22, color: "#062444" },
      cedula: { y: 344, fontSize: 21, color: "#062444" },
      intro: { y: 388, fontSize: 18, color: "#1E293B" },
      formacion: { startY: 424, fontSize: 20, lineHeight: 27, maxLines: 3, color: "#062444" },
      horasUbicacion: { fontSize: 17, color: "#1E293B" },
      notaCredencial: { fontSize: 15, color: "#334155" },
      fecha: { fontSize: 17, color: "#062444" },

      // Recuadro de registro en la esquina inferior izquierda
      table: {
        x: 74,
        y: 586,
        width: 316,
        leftColRatio: 0.52,
        row1Height: 32,   // Duración + 08 horas.
        rowHeight: 21,    // 8 filas siguientes -> altura total = 200 px (termina en y=786)
        borderColor: "#1E293B",
        fillColor: "#FFFFFF",
        textColor: "#0F172A"
      },

      // Posiciones posibles del QR + Código de Certificado
      qrSize: 112,
      qrCorners: {
        "bottom-right": { x: 942, y: 648 },
        "top-right":    { x: 942, y: 44 },
        "top-left":     { x: 56,  y: 44 },
        "bottom-left":  { x: 56,  y: 648 }
      },
      codigoCertFontSize: 10.5,
      codigoCertColor: "#062444"
    },
    cred: {
      width: 420,
      height: 660,
      pdfPtWidth: 315,
      pdfPtHeight: 495,
      centerX: 210,
      maxTextWidth: 356,
      nombre: { y: 226, maxFont: 21, minFont: 14, color: "#062444" },
      cedula: { y: 254, fontSize: 15, color: "#0068A5" },
      codigoCred: { y: 278, fontSize: 12.5, color: "#B45309" },
      formacion: { startY: 318, fontSize: 14, lineHeight: 19, maxLines: 2, color: "#062444" },
      fechas: { y: 368, fontSize: 12, color: "#0F172A" },
      qr: { x: 128, y: 396, size: 164 },
      qrLabel: { y: 582, fontSize: 11, color: "#062444" }
    }
  };

  // ==========================================================================
  // 2. GESTIÓN DE FONDOS SUBIDOS POR EL USUARIO Y ESQUINA DE QR
  // ==========================================================================
  let cleanOverlayMode = true;
  let certQrCorner = "bottom-right";
  const customBackgroundDataUrls = {};
  const customBackgroundImages = {};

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

  function persistBackgroundsToStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY_BG, JSON.stringify(customBackgroundDataUrls));
    } catch (_) {
      console.warn("[COFTAH TEMPLATES] Fondo demasiado grande para localStorage; activo en memoria.");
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
    if (img) {
      customBackgroundImages[key] = img;
      persistBackgroundsToStorage();
      return true;
    }
    delete customBackgroundDataUrls[key];
    return false;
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
    const specific = customBackgroundImages[makeBgKey(role, docType)];
    if (specific) return specific;
    // Si el usuario subió un fondo para un solo perfil (ej. operador), usarlo como respaldo opcional solo si coincide exactamente
    return null;
  }

  function setCleanOverlayMode(enabled) {
    // Siempre opera como capa limpia (mantenido por compatibilidad con admin.html)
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
  // 3. HELPERS DE FECHA (SIN DESFASE UTC) Y DIBUJO DE TEXTO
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

    // Formato ISO: YYYY-MM-DD (evita conversión a UTC que resta 1 día en UTC-4)
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
    }

    // Formato latino: DD/MM/YYYY o DD-MM-YYYY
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
  // 4. RECUADRO DE REGISTRO (ESQUINA INFERIOR IZQUIERDA DEL CERTIFICADO)
  // ==========================================================================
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

    // Fondo blanco limpio para garantizar legibilidad sobre cualquier ilustración de fondo
    ctx.fillStyle = t.fillColor;
    ctx.fillRect(t.x, t.y, t.width, totalHeight);

    // Borde exterior y divisiones internas nítidas
    ctx.strokeStyle = t.borderColor;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(t.x, t.y, t.width, totalHeight);

    // Posiciones Y acumuladas de cada fila
    const rowY = [t.y];
    rowY.push(t.y + t.row1Height);
    for (let i = 1; i <= 8; i++) {
      rowY.push(t.y + t.row1Height + t.rowHeight * i);
    }

    // Líneas horizontales internas
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < rowY.length - 1; i++) {
      ctx.moveTo(t.x, rowY[i]);
      ctx.lineTo(t.x + t.width, rowY[i]);
    }
    // Línea vertical divisoria en filas 2-3 (Fechas) y filas 5-9 (Código..Facilitador)
    ctx.moveTo(splitX, rowY[1]);
    ctx.lineTo(splitX, rowY[3]);
    ctx.moveTo(splitX, rowY[4]);
    ctx.lineTo(splitX, rowY[9]);
    ctx.stroke();

    ctx.fillStyle = t.textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Fila 1 (combinada): Duración: / 08 horas.
    ctx.font = "bold 11px Inter, Arial, sans-serif";
    ctx.fillText("Duración:", fullCenterX, rowY[0] + 10.5);
    ctx.font = "500 11px Inter, Arial, sans-serif";
    ctx.fillText(horasText, fullCenterX, rowY[0] + 23.5);

    const midY = (idx) => (rowY[idx] + rowY[idx + 1]) / 2 + 0.5;
    const padL = leftW - 12;
    const padR = rightW - 12;

    // Fila 2: Fecha de Inicio | Fecha de Culminación
    drawFittedText(ctx, "Fecha de Inicio", leftCenterX, midY(1), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Fecha de Culminación", rightCenterX, midY(1), padR, 10.5, 8.5, "bold");

    // Fila 3: valores fechas
    drawFittedText(ctx, fechaInicioStr, leftCenterX, midY(2), padL, 10.5, 8.5, "500");
    drawFittedText(ctx, fechaCulmStr, rightCenterX, midY(2), padR, 10.5, 8.5, "500");

    // Fila 4 (combinada): Registro
    drawFittedText(ctx, "Registro", fullCenterX, midY(3), t.width - 16, 11, 9, "bold");

    // Fila 5: Código | Libro No.
    drawFittedText(ctx, "Código", leftCenterX, midY(4), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Libro No.", rightCenterX, midY(4), padR, 10.5, 8.5, "bold");

    // Fila 6: valores Código | Libro No.
    drawFittedText(ctx, codigoCurso, leftCenterX, midY(5), padL, 10.5, 8, "500");
    drawFittedText(ctx, numeroLibro, rightCenterX, midY(5), padR, 10.5, 8, "500");

    // Fila 7: Certificado | Folio No.
    drawFittedText(ctx, "Certificado", leftCenterX, midY(6), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, "Folio No.", rightCenterX, midY(6), padR, 10.5, 8.5, "bold");

    // Fila 8: valores Certificado | Folio No.
    drawFittedText(ctx, certCode, leftCenterX, midY(7), padL, 10, 7.5, "500");
    drawFittedText(ctx, numeroFolio, rightCenterX, midY(7), padR, 10.5, 8, "500");

    // Fila 9: Facilitador | Nombre del Facilitador
    drawFittedText(ctx, "Facilitador", leftCenterX, midY(8), padL, 10.5, 8.5, "bold");
    drawFittedText(ctx, facilitador, rightCenterX, midY(8), padR, 10, 7.5, "500");

    ctx.restore();
  }

  // ==========================================================================
  // 5. RENDERIZADO DE CERTIFICADO HORIZONTAL (1100 x 850 px)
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

    // 1. Fondo blanco puro o fondo ilustrado subido por el usuario
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    if (activeBg) {
      ctx.drawImage(activeBg, 0, 0, W, H);
    }

    // 2. Bloque de texto central dinámico (sin encabezados, logos ni firmas fijas)
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    // Nombre completo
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

    // Cédula formateada (C.I: V.-16.251.498)
    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I: ${formatCedulaVisual(data.cedula)}`, cx, cfg.cedula.y);

    // Frase introductoria
    ctx.fillStyle = cfg.intro.color;
    ctx.font = `500 ${cfg.intro.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText("Por haber culminado la Acción de Formación", cx, cfg.intro.y);

    // Nombre de la formación entre comillas (hasta 3 líneas automáticas)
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

    // Flujo vertical controlado para no invadir el recuadro ni las firmas (y <= 564)
    const spacingAfterCourse = linesUsed >= 3 ? 6 : 12;
    const lineStep = linesUsed >= 3 ? 28 : 32;
    let cursorY = cfg.formacion.startY + linesUsed * cfg.formacion.lineHeight + spacingAfterCourse;

    // Horas y ubicación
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

    // Nota de credencial de aprobación
    ctx.fillStyle = cfg.notaCredencial.color;
    ctx.font = `500 ${cfg.notaCredencial.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      "Este certificado viene acompañado con una Credencial de Aprobación.",
      cx,
      cursorY
    );

    cursorY += lineStep;

    // Fecha larga en español
    ctx.fillStyle = cfg.fecha.color;
    ctx.font = `bold ${cfg.fecha.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(
      `Fecha: ${formatLongDateES(data.fecha_emision_iso || data.emision)}.`,
      cx,
      cursorY
    );

    // 3. Recuadro de registro en la esquina inferior izquierda
    drawRegistrationTable(ctx, data);

    // 4. Código QR + Código de Certificado (esquina seleccionable; por defecto bottom-right)
    const certCode = String(data.codigo || data.id_certificado || "CERT-PENDIENTE").trim();
    const cornerPos = cfg.qrCorners[certQrCorner] || cfg.qrCorners["bottom-right"];
    const qrUrl = buildQrUrlSafe(data.hash, certCode);
    const qrCanvas = renderQrCanvas(qrUrl);

    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cornerPos.x - 5, cornerPos.y - 5, cfg.qrSize + 10, cfg.qrSize + 10);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.strokeRect(cornerPos.x - 5, cornerPos.y - 5, cfg.qrSize + 10, cfg.qrSize + 10);
      ctx.drawImage(qrCanvas, cornerPos.x, cornerPos.y, cfg.qrSize, cfg.qrSize);
    }

    ctx.textAlign = "center";
    ctx.fillStyle = cfg.codigoCertColor;
    drawFittedText(
      ctx,
      `CÓD: ${certCode}`,
      cornerPos.x + cfg.qrSize / 2,
      cornerPos.y + cfg.qrSize + 17,
      cfg.qrSize + 44,
      cfg.codigoCertFontSize,
      8,
      "bold"
    );
  }

  // ==========================================================================
  // 6. RENDERIZADO DE CREDENCIAL VERTICAL (420 x 660 px)
  //    Capa 100% limpia: solo contenido dinámico + Código de Credencial + QR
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

    // Fondo blanco puro o fondo subido por el usuario
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    if (customBg) {
      ctx.drawImage(customBg, 0, 0, W, H);
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    // Nombre completo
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

    // Cédula
    ctx.fillStyle = cfg.cedula.color;
    ctx.font = `bold ${cfg.cedula.fontSize}px Inter, Arial, sans-serif`;
    ctx.fillText(`C.I.: ${formatCedulaVisual(data.cedula)}`, cx, cfg.cedula.y);

    // Código de Credencial exclusivo (separado del código de certificado)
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

    // Nombre de la formación (hasta 2 líneas)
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

    // Fechas de emisión y vencimiento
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

    // Código QR apuntando al expediente del participante
    const qrUrl = buildQrUrlSafe(data.hash, data.codigo);
    const qrCanvas = renderQrCanvas(qrUrl);
    if (qrCanvas) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.strokeRect(cfg.qr.x - 5, cfg.qr.y - 5, cfg.qr.size + 10, cfg.qr.size + 10);
      ctx.drawImage(qrCanvas, cfg.qr.x, cfg.qr.y, cfg.qr.size, cfg.qr.size);
    }

    ctx.fillStyle = cfg.qrLabel.color;
    drawFittedText(
      ctx,
      `EXPEDIENTE: ${data.hash || "PENDIENTE"}`,
      cx,
      cfg.qrLabel.y,
      cfg.maxTextWidth,
      cfg.qrLabel.fontSize,
      9,
      "bold"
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
  // 7. EXPORTACIONES PDF CONSOLIDADO (CARTA HORIZONTAL) Y ZIP DE CREDENCIALES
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
      // Liberar memoria del canvas temporal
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
    await restoreStateFromStorage();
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
