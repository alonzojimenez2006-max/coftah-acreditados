/**
 * ============================================================================
 * COFTAH ACREDITADOS - MOTOR DE CONSULTA PÚBLICA (main-public.js)
 * Arquitectura: Neon PostgreSQL + Vercel Serverless (/api/public)
 * Gestiona la lógica de:
 *   1) index.html      -> Buscador corporativo por cédula, nombre, perfil y estado.
 *   2) expediente.html -> Vista oficial al escanear el QR (muestra Código de
 *                         Certificado, Código de Credencial y datos de registro).
 * Requiere: coftah-core.js
 * ============================================================================
 */

(function (window, document) {
  "use strict";

  const PAGE_SIZE = 20;
  const MIN_QUERY_LENGTH = 3;
  let currentPage = 1;
  let totalPages = 1;
  let searchDebounceTimer = null;

  function sortCoursesNewestFirst(cursos) {
    if (!Array.isArray(cursos)) return [];
    return [...cursos].sort((a, b) => {
      const da = CoftahCore.parseFlexibleDate(a.fecha_emision)?.getTime() || 0;
      const db = CoftahCore.parseFlexibleDate(b.fecha_emision)?.getTime() || 0;
      if (db !== da) return db - da;
      return String(b.id_certificado || "").localeCompare(String(a.id_certificado || ""));
    });
  }

  function buildRegistroMetaText(c) {
    const parts = [];
    if (c.codigo_curso) parts.push(`Código: ${c.codigo_curso}`);
    if (c.numero_libro) parts.push(`Libro N.º ${c.numero_libro}`);
    if (c.numero_folio) parts.push(`Folio N.º ${c.numero_folio}`);
    if (c.facilitador) parts.push(`Facilitador: ${c.facilitador}`);
    return parts.join(" • ");
  }

  // ==========================================================================
  // MÓDULO A: BUSCADOR CORPORATIVO (index.html)
  // ==========================================================================
  function renderSearchPlaceholder(title, message, iconName = "user-search") {
    const tbody = document.getElementById("search-results-tbody");
    const pagination = document.getElementById("pagination-controls");
    if (!tbody) return;

    if (pagination) pagination.classList.add("hidden");

    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="py-12 px-4 text-center text-slate-500">
          <div class="flex flex-col items-center justify-center gap-2">
            <div class="p-3 rounded-full bg-coftah-light text-coftah-blue">
              <i data-lucide="${iconName}" class="w-6 h-6"></i>
            </div>
            <p class="text-sm font-semibold text-coftah-navy">${CoftahCore.escapeHtml(title)}</p>
            <p class="text-xs text-slate-500 max-w-md">${CoftahCore.escapeHtml(message)}</p>
          </div>
        </td>
      </tr>
    `;
    CoftahCore.refreshIcons();
  }

  function renderSearchLoading() {
    const tbody = document.getElementById("search-results-tbody");
    if (!tbody) return;
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="py-12 px-4 text-center">
          <div class="w-8 h-8 rounded-full border-4 border-coftah-light border-t-coftah-blue animate-spin mx-auto mb-3"></div>
          <p class="text-xs font-bold text-coftah-navy">Consultando registros en COFTAH ACREDITADOS...</p>
        </td>
      </tr>
    `;
  }

  function renderDirectoryRows(participants, totalCount, totalCapped = false) {
    const tbody = document.getElementById("search-results-tbody");
    const countEl = document.getElementById("search-results-count");
    const pagination = document.getElementById("pagination-controls");
    const prevBtn = document.getElementById("btn-prev-page");
    const nextBtn = document.getElementById("btn-next-page");
    const pageIndicator = document.getElementById("page-indicator");

    if (!tbody) return;

    if (!participants || participants.length === 0) {
      if (countEl) countEl.textContent = "0 participantes encontrados con los filtros aplicados.";
      renderSearchPlaceholder(
        "Sin resultados",
        "No se encontró ningún participante que coincida con la cédula, nombre o filtros seleccionados.",
        "search-x"
      );
      return;
    }

    totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    const startIdx = (currentPage - 1) * PAGE_SIZE + 1;
    const endIdx = Math.min(totalCount, currentPage * PAGE_SIZE);
    const totalLabel = totalCapped ? `${totalCount}+` : String(totalCount);

    if (countEl) {
      countEl.textContent = `Mostrando ${startIdx}–${endIdx} de ${totalLabel} participantes acreditados`;
    }

    tbody.innerHTML = "";
    participants.forEach((p) => {
      const cursos = sortCoursesNewestFirst(p.certificados || []);
      const summary = CoftahCore.summarizeParticipantStatus(cursos);
      const latestCourseName = cursos[0]?.nombre_curso
        ? `(${CoftahCore.escapeHtml(cursos[0].nombre_curso)})`
        : "";
      const expHref = `expediente.html?exp=${encodeURIComponent(p.qr_hash)}`;

      const tr = document.createElement("tr");
      tr.className = "hover:bg-slate-50 transition";
      tr.innerHTML = `
        <td class="py-3.5 px-4 font-mono font-bold text-coftah-navy whitespace-nowrap">
          ${CoftahCore.escapeHtml(p.cedula)}
        </td>
        <td class="py-3.5 px-4 font-bold text-slate-800">
          ${CoftahCore.escapeHtml(p.nombre_completo)}
        </td>
        <td class="py-3.5 px-4 whitespace-nowrap">
          <span class="px-2.5 py-1 rounded-lg bg-coftah-light text-coftah-blue font-bold text-xs">
            ${CoftahCore.escapeHtml(p.perfil)}
          </span>
        </td>
        <td class="py-3.5 px-4 text-xs text-slate-600">
          <strong>${cursos.length} ${cursos.length === 1 ? "formación" : "formaciones"}</strong> ${latestCourseName}
        </td>
        <td class="py-3.5 px-4 whitespace-nowrap">${summary.html}</td>
        <td class="py-3.5 px-4 text-right whitespace-nowrap">
          <a
            href="${expHref}"
            class="px-3 py-1.5 rounded-lg bg-coftah-navy hover:bg-coftah-blue text-white font-bold text-xs inline-flex items-center gap-1.5 transition"
          >
            <i data-lucide="external-link" class="w-3.5 h-3.5 text-coftah-gold"></i>
            <span>Ver Expediente</span>
          </a>
        </td>
      `;
      tbody.appendChild(tr);
    });

    if (pagination) {
      if (totalPages > 1) {
        pagination.classList.remove("hidden");
        if (pageIndicator) pageIndicator.textContent = `Página ${currentPage} de ${totalPages}`;
        if (prevBtn) prevBtn.disabled = currentPage <= 1;
        if (nextBtn) nextBtn.disabled = currentPage >= totalPages;
      } else {
        pagination.classList.add("hidden");
      }
    }

    CoftahCore.refreshIcons();
  }

  async function executeDirectorySearch(page = 1) {
    const countEl = document.getElementById("search-results-count");

    if (CoftahCore.isLocalFileProtocol()) {
      if (countEl) countEl.textContent = "Vista local sin servidor activo.";
      renderSearchPlaceholder(
        "Modo Vista Local Detectado",
        "Las consultas a Neon PostgreSQL funcionan al desplegar el proyecto en Vercel (vía /api/public).",
        "server-off"
      );
      return;
    }

    const rawQuery = (document.getElementById("search-input")?.value || "").trim();
    const roleFilter = document.getElementById("search-role-filter")?.value || "ALL";
    const statusFilter = document.getElementById("search-status-filter")?.value || "ALL";

    if (
      rawQuery.length > 0 &&
      rawQuery.length < MIN_QUERY_LENGTH &&
      roleFilter === "ALL" &&
      statusFilter === "ALL"
    ) {
      if (countEl) countEl.textContent = `Escriba al menos ${MIN_QUERY_LENGTH} caracteres para buscar.`;
      return;
    }

    if (rawQuery.length === 0 && roleFilter === "ALL" && statusFilter === "ALL") {
      if (countEl) countEl.textContent = "Ingrese un número de cédula o nombre para consultar expedientes.";
      renderSearchPlaceholder(
        "Consulta de Expedientes en Línea",
        "Escriba la cédula o el nombre completo del participante en la barra superior para desplegar sus acreditaciones vigentes e historial en COFTAH.",
        "user-search"
      );
      return;
    }

    currentPage = Math.max(1, page);
    renderSearchLoading();

    try {
      const params = new URLSearchParams({
        mode: "search",
        q: rawQuery,
        perfil: roleFilter,
        estado: statusFilter,
        page: String(currentPage),
        limit: String(PAGE_SIZE)
      });

      const res = await CoftahCore.apiFetch(`/api/public?${params.toString()}`, {
        method: "GET"
      });

      renderDirectoryRows(
        res.participants || [],
        Number(res.total || 0),
        Boolean(res.totalCapped)
      );
    } catch (err) {
      if (err.status === 503 && err.payload?.config) {
        CoftahCore.applyGlobalLockScreen(err.payload.config);
        return;
      }
      console.error("[COFTAH PUBLIC] Error en búsqueda:", err);
      if (countEl) countEl.textContent = "Error al consultar la base de datos.";
      renderSearchPlaceholder(
        "No se pudo completar la consulta",
        err.message || "Verifique su conexión a internet o el estado del servicio.",
        "alert-triangle"
      );
    }
  }

  function initSearchPage() {
    const searchInput = document.getElementById("search-input");
    const searchBtn = document.getElementById("btn-search");
    const roleSelect = document.getElementById("search-role-filter");
    const statusSelect = document.getElementById("search-status-filter");
    const clearBtn = document.getElementById("btn-clear-search");
    const prevBtn = document.getElementById("btn-prev-page");
    const nextBtn = document.getElementById("btn-next-page");

    if (searchBtn) {
      searchBtn.addEventListener("click", () => executeDirectorySearch(1));
    }

    if (searchInput) {
      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          clearTimeout(searchDebounceTimer);
          executeDirectorySearch(1);
        }
      });

      searchInput.addEventListener("input", () => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          executeDirectorySearch(1);
        }, 420);
      });
    }

    if (roleSelect) roleSelect.addEventListener("change", () => executeDirectorySearch(1));
    if (statusSelect) statusSelect.addEventListener("change", () => executeDirectorySearch(1));

    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        if (searchInput) searchInput.value = "";
        if (roleSelect) roleSelect.value = "ALL";
        if (statusSelect) statusSelect.value = "ALL";
        currentPage = 1;
        const countEl = document.getElementById("search-results-count");
        if (countEl) countEl.textContent = "Ingrese un número de cédula o nombre para consultar expedientes.";
        renderSearchPlaceholder(
          "Consulta de Expedientes en Línea",
          "Escriba la cédula o el nombre completo del participante en la barra superior para desplegar sus acreditaciones vigentes e historial en COFTAH.",
          "user-search"
        );
      });
    }

    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        if (currentPage > 1) executeDirectorySearch(currentPage - 1);
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        if (currentPage < totalPages) executeDirectorySearch(currentPage + 1);
      });
    }
  }

  // ==========================================================================
  // MÓDULO B: VISTA DE EXPEDIENTE POR ESCANEO QR (expediente.html)
  // ==========================================================================
  function showExpedienteError(title, message) {
    const loadingEl = document.getElementById("expediente-loading");
    const cardEl = document.getElementById("expediente-card");
    const errorEl = document.getElementById("expediente-error");
    const titleEl = document.getElementById("expediente-error-title");
    const msgEl = document.getElementById("expediente-error-msg");

    if (loadingEl) loadingEl.classList.add("hidden");
    if (cardEl) cardEl.classList.add("hidden");
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.innerHTML = message;
    if (errorEl) errorEl.classList.remove("hidden");

    CoftahCore.refreshIcons();
  }

  function renderExpedienteData(person, scannedCertId) {
    const loadingEl = document.getElementById("expediente-loading");
    const errorEl = document.getElementById("expediente-error");
    const cardEl = document.getElementById("expediente-card");

    const cursos = sortCoursesNewestFirst(person.certificados || []);

    document.getElementById("qr-person-name").textContent = person.nombre_completo;
    document.getElementById("qr-person-cedula").textContent = person.cedula;
    document.getElementById("qr-person-role").textContent = person.perfil;
    document.getElementById("qr-person-hash").textContent = person.qr_hash;

    const totalHours = cursos.reduce((sum, c) => sum + (parseInt(c.horas_academicas, 10) || 0), 0);
    const activeCourses = cursos.filter(
      (c) => CoftahCore.evaluateCourseStatus(c.fecha_vencimiento).code !== "VENCIDO"
    ).length;

    document.getElementById("qr-stat-total").textContent = cursos.length;
    document.getElementById("qr-stat-hours").textContent = `${totalHours} hrs`;
    document.getElementById("qr-stat-active").textContent = activeCourses;

    const highlightContainer = document.getElementById("qr-highlighted-container");
    if (cursos.length === 0) {
      if (highlightContainer) highlightContainer.classList.add("hidden");
    } else {
      if (highlightContainer) highlightContainer.classList.remove("hidden");

      let highlighted = cursos[0];
      let highlightLabel = "Formación Más Reciente Registrada";

      if (scannedCertId) {
        const matched = cursos.find(
          (c) => String(c.id_certificado).toUpperCase() === String(scannedCertId).toUpperCase()
        );
        if (matched) {
          highlighted = matched;
          highlightLabel = "Documento Físico Escaneado Actualmente";
        } else {
          highlightLabel = "Última Formación Registrada (Credencial Consultada)";
        }
      }

      const st = CoftahCore.evaluateCourseStatus(highlighted.fecha_vencimiento);
      const credHighlight = highlighted.codigo_credencial
        ? ` • Credencial: ${highlighted.codigo_credencial}`
        : "";

      document.getElementById("qr-highlighted-label").textContent = highlightLabel;
      document.getElementById("qr-highlighted-course").textContent = highlighted.nombre_curso;
      document.getElementById("qr-highlighted-meta").textContent =
        `Certificado: ${highlighted.id_certificado}${credHighlight} • Emitido: ${CoftahCore.formatDateDMY(
          highlighted.fecha_emision,
          "—"
        )} • Duración: ${highlighted.horas_academicas} Horas Académicas`;

      document.getElementById("qr-highlighted-badge").innerHTML = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold ${st.badgeClass}">
          <span class="w-2 h-2 rounded-full ${st.dotClass}"></span>
          ${CoftahCore.escapeHtml(st.label)}
        </span>
      `;
    }

    const listEl = document.getElementById("qr-courses-list");
    listEl.innerHTML = "";

    if (cursos.length === 0) {
      listEl.innerHTML = `
        <div class="p-6 rounded-xl border border-slate-200 bg-slate-50 text-center text-xs text-slate-500">
          Este participante se encuentra registrado pero aún no posee formaciones asociadas.
        </div>
      `;
    } else {
      cursos.forEach((c, idx) => {
        const st = CoftahCore.evaluateCourseStatus(c.fecha_vencimiento);
        const isScanned =
          scannedCertId &&
          String(c.id_certificado).toUpperCase() === String(scannedCertId).toUpperCase();
        const registroExtra = buildRegistroMetaText(c);
        const credCodeLabel = c.codigo_credencial
          ? CoftahCore.escapeHtml(c.codigo_credencial)
          : "No asignado";

        const card = document.createElement("div");
        card.className = isScanned
          ? "p-4 rounded-xl border-2 border-coftah-gold bg-coftah-goldlight/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition shadow-sm"
          : "p-4 rounded-xl border border-slate-200 hover:border-coftah-blue/40 bg-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition shadow-sm";

        card.innerHTML = `
          <div class="flex items-start gap-3">
            <div class="w-8 h-8 rounded-lg bg-coftah-light text-coftah-navy font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5">
              #${cursos.length - idx}
            </div>
            <div>
              <h4 class="text-sm font-bold text-coftah-navy">
                ${CoftahCore.escapeHtml(c.nombre_curso)}
                ${
                  isScanned
                    ? '<span class="ml-1.5 px-2 py-0.5 rounded bg-coftah-gold text-coftah-navy text-[10px] font-extrabold uppercase">Escaneado</span>'
                    : ""
                }
              </h4>
              <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span class="px-2 py-0.5 rounded-md bg-coftah-light text-coftah-navy font-mono text-[11px] font-bold">
                  Certificado: ${CoftahCore.escapeHtml(c.id_certificado)}
                </span>
                <span class="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-mono text-[11px] font-bold">
                  Credencial: ${credCodeLabel}
                </span>
              </div>
              <p class="text-xs text-slate-500 mt-1">
                Emisión: <strong>${CoftahCore.escapeHtml(
                  CoftahCore.formatDateDMY(c.fecha_emision, "—")
                )}</strong> &bull;
                Intensidad: <strong>${CoftahCore.escapeHtml(c.horas_academicas)} horas</strong>
              </p>
              ${
                registroExtra
                  ? `<p class="text-[11px] text-slate-500 mt-0.5">${CoftahCore.escapeHtml(registroExtra)}</p>`
                  : ""
              }
            </div>
          </div>
          <div class="shrink-0">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${st.badgeClass}">
              <span class="w-2 h-2 rounded-full ${st.dotClass}"></span>
              ${CoftahCore.escapeHtml(st.label)}
            </span>
          </div>
        `;
        listEl.appendChild(card);
      });
    }

    document.getElementById(
      "qr-timestamp"
    ).textContent = `Consulta verificada: ${new Date().toLocaleString("es-VE")}`;

    if (loadingEl) loadingEl.classList.add("hidden");
    if (errorEl) errorEl.classList.add("hidden");
    if (cardEl) cardEl.classList.remove("hidden");

    CoftahCore.refreshIcons();
  }

  async function initExpedientePage() {
    if (CoftahCore.isLocalFileProtocol()) {
      showExpedienteError(
        "Modo Vista Local",
        "La validación de códigos QR contra <strong>Neon PostgreSQL</strong> se activa automáticamente al desplegar el sistema en Vercel."
      );
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const expHash = (params.get("exp") || "").trim();
    const certId = (params.get("cert") || "").trim();
    const cedulaParam = (params.get("cedula") || "").trim();

    if (!expHash && !cedulaParam) {
      showExpedienteError(
        "Enlace de Verificación Incompleto",
        "No se recibió ningún código de expediente en la dirección web. Escanee un código QR válido de <strong>COFTAH ACREDITADOS</strong> o busque manualmente por cédula."
      );
      return;
    }

    try {
      const queryParams = new URLSearchParams({ mode: "expediente" });
      if (expHash) {
        queryParams.set("exp", expHash);
      } else {
        queryParams.set("cedula", CoftahCore.normalizeCedula(cedulaParam));
      }

      const res = await CoftahCore.apiFetch(`/api/public?${queryParams.toString()}`, {
        method: "GET"
      });

      if (!res || !res.found || !res.participant) {
        showExpedienteError(
          "Expediente No Encontrado",
          "El código QR escaneado no corresponde a ningún participante registrado en la base de datos oficial de <strong>COFTAH ACREDITADOS</strong>. Verifique que la credencial sea auténtica."
        );
        return;
      }

      renderExpedienteData(res.participant, certId);
    } catch (err) {
      if (err.status === 503 && err.payload?.config) {
        CoftahCore.applyGlobalLockScreen(err.payload.config);
        return;
      }
      if (err.status === 404) {
        showExpedienteError(
          "Expediente No Encontrado",
          "El código QR escaneado no corresponde a ningún participante registrado en la base de datos oficial de <strong>COFTAH ACREDITADOS</strong>."
        );
        return;
      }
      console.error("[COFTAH PUBLIC] Error cargando expediente:", err);
      showExpedienteError(
        "Error de Conexión",
        "No fue posible verificar el expediente en este momento. Intente escanear el código nuevamente en unos segundos."
      );
    }
  }

  // ==========================================================================
  // ARRANQUE PRINCIPAL
  // ==========================================================================
  window.addEventListener("DOMContentLoaded", async () => {
    const page = document.body?.dataset?.page || "";
    const status = await CoftahCore.checkSystemStatus();

    if (!status.online) return;

    if (page === "index") {
      initSearchPage();
    } else if (page === "expediente") {
      await initExpedientePage();
    }
  });
})(window, document);
