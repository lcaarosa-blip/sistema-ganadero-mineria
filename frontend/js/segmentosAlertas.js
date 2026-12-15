import { CLUSTER_COLORS, addCell, formatNumber } from "./utils.js";

const clusterProfilesContainer = document.querySelector("#cluster-profiles");
const analyticsTableMode = document.querySelector("#analytics-table-mode");
const analyticsAlertsSearch = document.querySelector("#analytics-alerts-search");
const analyticsAlertsTable = document.querySelector("#analytics-alerts-table");
const alertsTableCount = document.querySelector("#alerts-table-count");
const alertsPaginationNav = document.querySelector("#alerts-pagination");

const ALERTS_PAGE_SIZE = 10;

let cachedData = null;
let currentPage = 1;
let searchQuery = "";

function renderClusterProfiles(clu) {
  if (!clusterProfilesContainer) return;
  clusterProfilesContainer.replaceChildren();
  const perfiles = clu?.perfiles || [];

  if (!perfiles.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Sin perfiles de clúster disponibles.";
    clusterProfilesContainer.append(empty);
    return;
  }

  perfiles.forEach((perfil, idx) => {
    const card = document.createElement("article");
    card.className = "cluster-card";

    const header = document.createElement("div");
    header.className = "cluster-card-header";

    const title = document.createElement("div");
    title.className = "cluster-title";
    const dot = document.createElement("span");
    dot.className = "cluster-dot";
    dot.style.background = CLUSTER_COLORS[idx % CLUSTER_COLORS.length];
    const titleText = document.createElement("span");
    titleText.textContent = `Grupo ${Number(perfil.cluster_id) + 1}: ${perfil.etiqueta}`;
    title.append(dot, titleText);

    const badge = document.createElement("span");
    badge.className = "cluster-count";
    badge.textContent = `${perfil.cantidad_animales} (${formatNumber(perfil.porcentaje_hato, 1)}%)`;
    header.append(title, badge);

    const metrics = document.createElement("div");
    metrics.className = "cluster-metrics";
    const items = [
      ["Peso prom.", perfil.ultimo_peso_promedio_kg != null ? `${formatNumber(perfil.ultimo_peso_promedio_kg, 1)} kg` : "Sin pesaje"],
      ["Edad prom.", `${formatNumber(perfil.edad_dias_promedio, 0)} días`],
      ["Cond. corporal", perfil.condicion_corporal_promedio != null ? `${formatNumber(perfil.condicion_corporal_promedio, 2)} / 5` : "—"],
      ["Costo sanitario", `$${formatNumber(perfil.costo_sanitario_promedio_usd, 2)}`],
      ["Leche diaria", perfil.litros_diarios_promedio != null ? `${formatNumber(perfil.litros_diarios_promedio, 1)} L/d` : "N/A"],
      ["Predominante", `${perfil.proposito_predominante} · ${perfil.raza_predominante}`]
    ];

    for (const [label, val] of items) {
      const box = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `${label}: `;
      box.append(strong, document.createTextNode(val));
      metrics.append(box);
    }

    const rec = document.createElement("p");
    rec.className = "cluster-rec";
    rec.textContent = perfil.recomendacion_gerencial || "";

    card.append(header, metrics, rec);
    clusterProfilesContainer.append(card);
  });
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function matchesSearch(item, normalizedQuery) {
  if (!normalizedQuery) return true;
  const haystack = normalizeText(
    [
      item.codigo_arete,
      item.nombre_alias,
      item.raza,
      item.nombre_potrero,
      item.cluster_etiqueta,
      item.motivo
    ].join(" ")
  );
  return haystack.includes(normalizedQuery);
}

function getVisiblePages(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const pages = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push("...");
  for (let page = start; page <= end; page += 1) {
    pages.push(page);
  }
  if (end < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

function createPageButton(label, targetPage, { active = false, disabled = false, ariaLabel } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `page-button${active ? " active" : ""}`;
  button.textContent = label;
  button.disabled = disabled;
  if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
  if (active) button.setAttribute("aria-current", "page");
  if (!disabled && !active) {
    button.addEventListener("click", () => {
      currentPage = targetPage;
      renderTable();
    });
  }
  return button;
}

function renderPagination(totalItems, pageRowsCount, totalPages, noun) {
  if (alertsTableCount) {
    if (totalItems === 0) {
      alertsTableCount.textContent = `0 ${noun}`;
    } else {
      const start = (currentPage - 1) * ALERTS_PAGE_SIZE + 1;
      const end = Math.min(start + pageRowsCount - 1, totalItems);
      alertsTableCount.textContent = `Mostrando ${start.toLocaleString("es-EC")}–${end.toLocaleString("es-EC")} de ${totalItems.toLocaleString("es-EC")} ${noun}`;
    }
  }

  if (!alertsPaginationNav) return;
  alertsPaginationNav.replaceChildren();
  if (totalItems === 0 || totalPages <= 1) return;

  alertsPaginationNav.append(
    createPageButton("Anterior", currentPage - 1, {
      disabled: currentPage <= 1,
      ariaLabel: "Página anterior"
    })
  );

  for (const item of getVisiblePages(currentPage, totalPages)) {
    if (item === "...") {
      const ellipsis = document.createElement("span");
      ellipsis.className = "page-ellipsis";
      ellipsis.textContent = "…";
      ellipsis.setAttribute("aria-hidden", "true");
      alertsPaginationNav.append(ellipsis);
    } else {
      alertsPaginationNav.append(
        createPageButton(String(item), item, {
          active: item === currentPage,
          ariaLabel: `Página ${item}`
        })
      );
    }
  }

  alertsPaginationNav.append(
    createPageButton("Siguiente", currentPage + 1, {
      disabled: currentPage >= totalPages,
      ariaLabel: "Página siguiente"
    })
  );
}

function renderEmptyRow(message) {
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = 6;
  td.className = "table-message";
  td.textContent = message;
  tr.append(td);
  analyticsAlertsTable.append(tr);
}

function renderTable() {
  if (!analyticsAlertsTable || !cachedData) return;
  analyticsAlertsTable.replaceChildren();
  const mode = analyticsTableMode?.value || "alertas";
  const normalizedQuery = normalizeText(searchQuery.trim());

  if (mode === "predicciones") {
    const filtered = (cachedData.predicciones_animales || [])
      .filter((a) => a.ultimo_peso !== null && a.ultimo_peso !== undefined)
      .filter((a) => matchesSearch(a, normalizedQuery))
      .sort((a, b) => Math.abs(Number(b.error_peso_kg || 0)) - Math.abs(Number(a.error_peso_kg || 0)));

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / ALERTS_PAGE_SIZE));
    currentPage = Math.min(Math.max(1, currentPage), totalPages);
    const startIdx = (currentPage - 1) * ALERTS_PAGE_SIZE;
    const rows = filtered.slice(startIdx, startIdx + ALERTS_PAGE_SIZE);

    renderPagination(totalItems, rows.length, totalPages, "animales");

    if (!rows.length) {
      renderEmptyRow(
        normalizedQuery
          ? "No se encontraron animales con pesaje que coincidan con tu búsqueda."
          : "No hay animales con pesaje para comparar."
      );
      return;
    }

    for (const a of rows) {
      const tr = document.createElement("tr");
      const err = Number(a.error_peso_kg || 0);
      const sevClass = err <= -60 ? "severity-alta" : err <= -30 ? "severity-media" : "severity-ok";
      const sevLabel = err <= -60 ? "Déficit alto" : err <= -30 ? "Déficit leve" : "En rango";

      const tdAnimal = document.createElement("td");
      const code = document.createElement("span");
      code.className = "animal-id";
      code.textContent = a.codigo_arete;
      const subAnimal = document.createElement("span");
      subAnimal.className = "cell-subtext";
      subAnimal.textContent = `${a.nombre_alias || "Sin alias"} · ${a.raza} · ${a.nombre_potrero}`;
      tdAnimal.append(code, subAnimal);
      tr.append(tdAnimal);

      const tdGrupo = document.createElement("td");
      const grpTitle = document.createElement("span");
      grpTitle.className = "cell-primary";
      grpTitle.textContent = `Grupo ${Number(a.cluster_id) + 1}`;
      const grpSub = document.createElement("span");
      grpSub.className = "cell-subtext";
      grpSub.textContent = a.cluster_etiqueta;
      tdGrupo.append(grpTitle, grpSub);
      tr.append(tdGrupo);

      const tdPeso = document.createElement("td");
      const pesoReal = document.createElement("span");
      pesoReal.className = "cell-primary";
      pesoReal.textContent = `Real: ${formatNumber(a.ultimo_peso, 1)} kg`;
      const subPeso = document.createElement("span");
      subPeso.className = "cell-subtext";
      subPeso.textContent = `Esperado: ${formatNumber(a.peso_predicho_kg, 1)} kg (${err >= 0 ? "+" : ""}${formatNumber(err, 1)} kg)`;
      tdPeso.append(pesoReal, subPeso);
      tr.append(tdPeso);

      const tdSalud = document.createElement("td");
      const condSpan = document.createElement("span");
      condSpan.className = "cell-primary";
      condSpan.textContent =
        a.condicion_corporal_promedio != null ? `Cond. ${formatNumber(a.condicion_corporal_promedio, 1)}/5` : "Sin evaluar";
      const subSalud = document.createElement("span");
      subSalud.className = "cell-subtext";
      subSalud.textContent = `Gasto vet.: $${formatNumber(a.costo_sanitario_acumulado, 2)}`;
      tdSalud.append(condSpan, subSalud);
      tr.append(tdSalud);

      const tdDiag = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `severity-badge ${sevClass}`;
      badge.textContent = sevLabel;
      tdDiag.append(badge);
      tr.append(tdDiag);

      addCell(
        tr,
        err <= -50
          ? "Revisar alimentación y suplementación para cerrar brecha de peso."
          : "Mantener seguimiento habitual de pesaje."
      );
      analyticsAlertsTable.append(tr);
    }
    return;
  }

  let alertas = cachedData.alertas_tempranas || [];
  if (mode === "alertas_alta") {
    alertas = alertas.filter((a) => a.severidad === "alta");
  }
  alertas = alertas.filter((a) => matchesSearch(a, normalizedQuery));

  const totalItems = alertas.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ALERTS_PAGE_SIZE));
  currentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (currentPage - 1) * ALERTS_PAGE_SIZE;
  const pageAlertas = alertas.slice(startIdx, startIdx + ALERTS_PAGE_SIZE);

  renderPagination(totalItems, pageAlertas.length, totalPages, "alertas");

  if (!pageAlertas.length) {
    renderEmptyRow(
      normalizedQuery
        ? "No se encontraron alertas que coincidan con tu búsqueda."
        : "No se detectaron alertas tempranas para el filtro seleccionado."
    );
    return;
  }

  for (const a of pageAlertas) {
    const tr = document.createElement("tr");

    const tdAnimal = document.createElement("td");
    const code = document.createElement("span");
    code.className = "animal-id";
    code.textContent = a.codigo_arete;
    const subAnimal = document.createElement("span");
    subAnimal.className = "cell-subtext";
    subAnimal.textContent = `${a.nombre_alias || "Sin alias"} · ${a.raza} · ${a.nombre_potrero}`;
    tdAnimal.append(code, subAnimal);
    tr.append(tdAnimal);

    const tdGrupo = document.createElement("td");
    const grpTitle = document.createElement("span");
    grpTitle.className = "cell-primary";
    grpTitle.textContent = `Grupo ${Number(a.cluster_id) + 1}`;
    const grpSub = document.createElement("span");
    grpSub.className = "cell-subtext";
    grpSub.textContent = a.cluster_etiqueta;
    tdGrupo.append(grpTitle, grpSub);
    tr.append(tdGrupo);

    const tdPeso = document.createElement("td");
    const pesoReal = document.createElement("span");
    pesoReal.className = "cell-primary";
    pesoReal.textContent =
      a.ultimo_peso != null ? `Real: ${formatNumber(a.ultimo_peso, 1)} kg` : "Sin pesaje";
    const subPeso = document.createElement("span");
    subPeso.className = "cell-subtext";
    subPeso.textContent = `Esperado: ${formatNumber(a.peso_predicho_kg, 1)} kg`;
    tdPeso.append(pesoReal, subPeso);
    tr.append(tdPeso);

    const tdSalud = document.createElement("td");
    const condSpan = document.createElement("span");
    condSpan.className = "cell-primary";
    condSpan.textContent =
      a.condicion_corporal_promedio != null ? `Cond. ${formatNumber(a.condicion_corporal_promedio, 1)}/5` : "Sin evaluar";
    const subSalud = document.createElement("span");
    subSalud.className = "cell-subtext";
    subSalud.textContent = `Gasto vet.: $${formatNumber(a.costo_sanitario_acumulado, 2)}`;
    tdSalud.append(condSpan, subSalud);
    tr.append(tdSalud);

    const tdDiag = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `severity-badge severity-${a.severidad === "alta" ? "alta" : "media"}`;
    badge.textContent = a.severidad === "alta" ? "Prioridad alta" : "Prioridad media";
    const motivoSpan = document.createElement("span");
    motivoSpan.className = "cell-subtext";
    motivoSpan.textContent = a.motivo;
    tdDiag.append(badge, motivoSpan);
    tr.append(tdDiag);

    addCell(tr, a.accion_recomendada);
    analyticsAlertsTable.append(tr);
  }
}

export function initSegmentosAlertasSection() {
  if (analyticsTableMode) {
    analyticsTableMode.addEventListener("change", () => {
      currentPage = 1;
      renderTable();
    });
  }
  if (analyticsAlertsSearch) {
    analyticsAlertsSearch.addEventListener("input", () => {
      searchQuery = analyticsAlertsSearch.value;
      currentPage = 1;
      renderTable();
    });
  }
}

export function renderSegmentosAlertas(data) {
  cachedData = data;
  currentPage = 1;
  renderClusterProfiles(data.modelos?.clustering_hato);
  renderTable();
}
