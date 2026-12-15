import {
  clearBanner,
  displayDate,
  formatNumber,
  request,
  showBanner
} from "./utils.js";

const noticeEl = document.querySelector("#campo-notice");
const searchInput = document.querySelector("#campo-animal-search");
const searchResults = document.querySelector("#campo-search-results");
const clearAnimalBtn = document.querySelector("#campo-clear-animal");
const emptyStateEl = document.querySelector("#campo-empty-state");
const selectedCardEl = document.querySelector("#campo-selected-card");

const selCodeEl = document.querySelector("#campo-sel-code");
const selMetaEl = document.querySelector("#campo-sel-meta");
const selEstadoEl = document.querySelector("#campo-sel-estado");
const selPotreroEl = document.querySelector("#campo-sel-potrero");
const selPastoEl = document.querySelector("#campo-sel-pasto");
const selPesoEl = document.querySelector("#campo-sel-peso");
const selPesoSubEl = document.querySelector("#campo-sel-peso-sub");
const selCondEl = document.querySelector("#campo-sel-cond");
const selSuplementoEl = document.querySelector("#campo-sel-suplemento");
const selSaludEl = document.querySelector("#campo-sel-salud");
const selSaludSubEl = document.querySelector("#campo-sel-salud-sub");

const pesajeForm = document.querySelector("#pesaje-form");
const pesajeAnimalDisplay = document.querySelector("#pesaje-animal-display");
const pesajePotreroDisplay = document.querySelector("#pesaje-potrero-display");
const pesajeTargetInfo = document.querySelector("#pesaje-target-info");
const pesajeFechaInput = document.querySelector("#pesaje-fecha");
const pesajeSuplementoSelect = document.querySelector("#pesaje-suplemento");
const pesajeSubmitBtn = document.querySelector("#pesaje-submit-btn");

const sanitarioForm = document.querySelector("#sanitario-form");
const sanitarioAnimalDisplay = document.querySelector("#sanitario-animal-display");
const sanitarioPotreroDisplay = document.querySelector("#sanitario-potrero-display");
const sanitarioTargetInfo = document.querySelector("#sanitario-target-info");
const sanitarioFechaInput = document.querySelector("#sanitario-fecha");
const sanitarioSubmitBtn = document.querySelector("#sanitario-submit-btn");

const historyScopeSelect = document.querySelector("#campo-history-scope");
const pesajesTableBody = document.querySelector("#pesajes-history-table");
const sanitariosTableBody = document.querySelector("#sanitarios-history-table");

const EVENT_LABELS = {
  Vacunacion: { label: "Vacunación", cls: "event-vacunacion" },
  Desparasitacion: { label: "Desparasitación", cls: "event-desparasitacion" },
  Enfermedad: { label: "Enfermedad", cls: "event-enfermedad" },
  Tratamiento: { label: "Tratamiento", cls: "event-tratamiento" }
};

const ESTADOS_BLOQUEADOS = new Set(["Fallecido", "Vendido"]);

function setFormFieldsDisabled(formEl, disabled) {
  if (!formEl) return;
  for (const field of formEl.elements) {
    if (field.readOnly) continue;
    field.disabled = disabled;
  }
}
let selectedAnimal = null;
let searchTimer = null;
let onDataChangedCallback = null;
let initializedHistory = false;

function todayISO() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function setDefaultDates() {
  const today = todayISO();
  if (pesajeFechaInput && !pesajeFechaInput.value) pesajeFechaInput.value = today;
  if (sanitarioFechaInput && !sanitarioFechaInput.value) sanitarioFechaInput.value = today;
}

function hideDropdown() {
  if (searchResults) searchResults.hidden = true;
}

function renderSearchDropdown(items) {
  if (!searchResults) return;
  searchResults.replaceChildren();

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "search-result-item";
    empty.textContent = "No se encontraron animales con ese criterio.";
    searchResults.append(empty);
    searchResults.hidden = false;
    return;
  }

  for (const animal of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "search-result-item";
    btn.setAttribute("role", "option");

    const left = document.createElement("div");
    const main = document.createElement("span");
    main.className = "search-result-main";
    main.textContent = `${animal.codigo_arete}${animal.nombre_alias ? ` · ${animal.nombre_alias}` : ""}`;
    const sub = document.createElement("span");
    sub.className = "search-result-sub";
    const prop = animal.proposito === "Doble Proposito" ? "Doble propósito" : animal.proposito;
    sub.textContent = `${animal.raza} · ${animal.sexo === "H" ? "Hembra" : "Macho"} · ${prop} · ${animal.estado}`;
    left.append(main, sub);

    const potreroTag = document.createElement("span");
    potreroTag.className = "search-result-potrero";
    potreroTag.textContent = animal.nombre_potrero;

    btn.append(left, potreroTag);
    btn.addEventListener("click", () => {
      hideDropdown();
      selectAnimalById(animal.id_animal, true);
    });
    searchResults.append(btn);
  }

  searchResults.hidden = false;
}

async function runAnimalSearch(queryText) {
  try {
    const params = new URLSearchParams({ page: "1", limit: "8" });
    if (queryText.trim()) params.set("buscar", queryText.trim());
    const result = await request(`/api/animales?${params}`);
    renderSearchDropdown(result.data || []);
  } catch (error) {
    showBanner(noticeEl, `No se pudo buscar animales: ${error.message}`, "error");
  }
}

function renderSelectedCard(summary) {
  const { animal, ultimo_pesaje: up, variacion_peso_kg: delta, resumen_sanitario: san } = summary;
  selectedAnimal = animal;

  const nombreTexto = `${animal.codigo_arete}${animal.nombre_alias ? ` · ${animal.nombre_alias}` : ""}`;
  const prop = animal.proposito === "Doble Proposito" ? "Doble propósito" : animal.proposito;

  selCodeEl.textContent = nombreTexto;
  selMetaEl.textContent =
    `${animal.raza} · ${animal.sexo === "H" ? "Hembra" : "Macho"} · ${prop} · Nacido: ${displayDate(animal.fecha_nacimiento)}`;
  selEstadoEl.textContent = animal.estado || "Activo";
  selEstadoEl.className = `badge${animal.estado === "Activo" ? "" : " inactive"}`;

  selPotreroEl.textContent = animal.nombre_potrero;
  selPastoEl.textContent = `Pasto: ${animal.tipo_pasto}`;

  if (up) {
    selPesoEl.textContent = `${formatNumber(up.peso_kg, 1)} kg`;
    let deltaTxt = "Primer pesaje registrado";
    if (delta !== null && delta !== undefined) {
      if (delta > 0) deltaTxt = `Subió +${formatNumber(delta, 1)} kg vs. anterior`;
      else if (delta < 0) deltaTxt = `Bajó ${formatNumber(delta, 1)} kg vs. anterior`;
      else deltaTxt = "Sin cambio vs. anterior";
    }
    selPesoSubEl.textContent = `${displayDate(up.fecha_pesaje)} · ${deltaTxt}`;

    selCondEl.textContent = `${formatNumber(up.condicion_corporal, 1)} / 5`;
    selSuplementoEl.textContent = `Suplemento: ${up.tipo_suplemento || "Ninguno"}`;
  } else {
    selPesoEl.textContent = "Sin pesajes";
    selPesoSubEl.textContent = "Aún no tiene controles de peso";
    selCondEl.textContent = "Sin evaluar";
    selSuplementoEl.textContent = "Suplemento: Ninguno";
  }

  if (san.total_eventos > 0) {
    selSaludEl.textContent = `${san.total_eventos} evento(s) · ${san.total_vacunas} vacuna(s)`;
    const ult = san.ultimo_evento;
    const tipoLabel = EVENT_LABELS[ult?.tipo_evento]?.label || ult?.tipo_evento || "";
    selSaludSubEl.textContent = ult
      ? `Último: ${tipoLabel} (${ult.medicamento}, ${displayDate(ult.fecha_evento)}) · Total: $${formatNumber(san.costo_acumulado, 2)}`
      : `Gasto acumulado: $${formatNumber(san.costo_acumulado, 2)}`;
  } else {
    selSaludEl.textContent = "Sin eventos registrados";
    selSaludSubEl.textContent = "Gasto veterinario: $0,00";
  }

  emptyStateEl.hidden = true;
  selectedCardEl.hidden = false;
  clearAnimalBtn.hidden = false;

  const potreroTexto = `${animal.nombre_potrero} (${animal.tipo_pasto})`;
  pesajeAnimalDisplay.value = nombreTexto;
  pesajePotreroDisplay.value = potreroTexto;
  sanitarioAnimalDisplay.value = nombreTexto;
  sanitarioPotreroDisplay.value = potreroTexto;

  const isLocked = ESTADOS_BLOQUEADOS.has(animal.estado);
  setFormFieldsDisabled(pesajeForm, isLocked);
  setFormFieldsDisabled(sanitarioForm, isLocked);
  pesajeSubmitBtn.disabled = isLocked;
  sanitarioSubmitBtn.disabled = isLocked;

  if (isLocked) {
    const lockMsg = `Registro bloqueado: ${animal.codigo_arete} figura como ${animal.estado} (solo consulta de historial).`;
    pesajeTargetInfo.textContent = lockMsg;
    sanitarioTargetInfo.textContent = lockMsg;
    showBanner(
      noticeEl,
      `${nombreTexto} figura como ${animal.estado}. Solo puedes consultar su historial; no se permiten nuevos pesajes ni eventos sanitarios.`,
      "error"
    );
  } else {
    pesajeTargetInfo.textContent = `Registrando control de peso para ${nombreTexto}.`;
    sanitarioTargetInfo.textContent = `Registrando vacuna o tratamiento para ${nombreTexto}.`;
  }

  if (up?.tipo_suplemento && pesajeSuplementoSelect) {
    const match = Array.from(pesajeSuplementoSelect.options).some(
      (opt) => opt.value === up.tipo_suplemento
    );
    if (match) pesajeSuplementoSelect.value = up.tipo_suplemento;
  }

  const selectedOpt = historyScopeSelect?.querySelector('option[value="seleccionado"]');
  if (selectedOpt) {
    selectedOpt.disabled = false;
    selectedOpt.textContent = `Solo ${animal.codigo_arete}`;
  }
}

function clearSelectedAnimal() {
  selectedAnimal = null;
  searchInput.value = "";
  emptyStateEl.hidden = false;
  selectedCardEl.hidden = true;
  clearAnimalBtn.hidden = true;

  pesajeAnimalDisplay.value = "";
  pesajePotreroDisplay.value = "";
  sanitarioAnimalDisplay.value = "";
  sanitarioPotreroDisplay.value = "";
  setFormFieldsDisabled(pesajeForm, false);
  setFormFieldsDisabled(sanitarioForm, false);
  pesajeTargetInfo.textContent = "Selecciona un animal arriba para habilitar el registro.";
  sanitarioTargetInfo.textContent = "Selecciona un animal arriba para registrar vacunas o tratamientos.";
  pesajeSubmitBtn.disabled = true;
  sanitarioSubmitBtn.disabled = true;
  clearBanner(noticeEl);

  const selectedOpt = historyScopeSelect?.querySelector('option[value="seleccionado"]');
  if (selectedOpt) {
    selectedOpt.disabled = true;
    selectedOpt.textContent = "Solo el animal seleccionado";
  }
  if (historyScopeSelect) {
    historyScopeSelect.value = "todos";
  }
  loadCampoHistory();
}

async function selectAnimalById(idAnimal, focusScope = false) {
  try {
    clearBanner(noticeEl);
    const summary = await request(`/api/animales/${idAnimal}/resumen-campo`);
    renderSelectedCard(summary);
    searchInput.value = summary.animal.codigo_arete;
    if (focusScope && historyScopeSelect) {
      historyScopeSelect.value = "seleccionado";
    }
    await loadCampoHistory();
  } catch (error) {
    showBanner(noticeEl, `No se pudo cargar la ficha del animal: ${error.message}`, "error");
  }
}

function renderEmptyTable(tbody, message) {
  tbody.replaceChildren();
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = 4;
  td.className = "table-message";
  td.textContent = message;
  tr.append(td);
  tbody.append(tr);
}

function renderPesajesHistory(rows) {
  if (!pesajesTableBody) return;
  if (!rows.length) {
    renderEmptyTable(pesajesTableBody, "No hay pesajes registrados para esta vista.");
    return;
  }

  pesajesTableBody.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");

    const tdAnimal = document.createElement("td");
    const code = document.createElement("span");
    code.className = "animal-id";
    code.textContent = row.codigo_arete;
    const sub = document.createElement("span");
    sub.className = "cell-subtext";
    sub.textContent = `${row.nombre_alias || "Sin alias"} · ${row.nombre_potrero}`;
    tdAnimal.append(code, sub);
    tr.append(tdAnimal);

    const tdFecha = document.createElement("td");
    tdFecha.textContent = displayDate(row.fecha_pesaje);
    tr.append(tdFecha);

    const tdPeso = document.createElement("td");
    const pesoMain = document.createElement("span");
    pesoMain.className = "cell-primary";
    pesoMain.textContent = `${formatNumber(row.peso_kg, 1)} kg`;
    const deltaBadge = document.createElement("span");
    const delta = row.variacion_kg === null || row.variacion_kg === undefined
      ? null
      : Number(row.variacion_kg);
    if (delta === null) {
      deltaBadge.className = "delta-badge delta-neutral";
      deltaBadge.textContent = "Primer pesaje";
    } else if (delta > 0) {
      deltaBadge.className = "delta-badge delta-up";
      deltaBadge.textContent = `Subió +${formatNumber(delta, 1)} kg`;
    } else if (delta < 0) {
      deltaBadge.className = "delta-badge delta-down";
      deltaBadge.textContent = `Bajó ${formatNumber(delta, 1)} kg`;
    } else {
      deltaBadge.className = "delta-badge delta-neutral";
      deltaBadge.textContent = "Sin cambio";
    }
    tdPeso.append(pesoMain, deltaBadge);
    tr.append(tdPeso);

    const tdCond = document.createElement("td");
    const condMain = document.createElement("span");
    condMain.className = "cell-primary";
    condMain.textContent = `Cond. ${formatNumber(row.condicion_corporal, 1)}/5`;
    const supSub = document.createElement("span");
    supSub.className = "cell-subtext";
    supSub.textContent = row.tipo_suplemento || "Ninguno";
    tdCond.append(condMain, supSub);
    tr.append(tdCond);

    pesajesTableBody.append(tr);
  }
}

function renderSanitariosHistory(rows) {
  if (!sanitariosTableBody) return;
  if (!rows.length) {
    renderEmptyTable(sanitariosTableBody, "No hay vacunas ni eventos sanitarios para esta vista.");
    return;
  }

  sanitariosTableBody.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");

    const tdAnimal = document.createElement("td");
    const code = document.createElement("span");
    code.className = "animal-id";
    code.textContent = row.codigo_arete;
    const sub = document.createElement("span");
    sub.className = "cell-subtext";
    sub.textContent = `${row.nombre_alias || "Sin alias"} · ${row.nombre_potrero}`;
    tdAnimal.append(code, sub);
    tr.append(tdAnimal);

    const tdFecha = document.createElement("td");
    tdFecha.textContent = displayDate(row.fecha_evento);
    tr.append(tdFecha);

    const tdTipo = document.createElement("td");
    const info = EVENT_LABELS[row.tipo_evento] || {
      label: row.tipo_evento,
      cls: "event-tratamiento"
    };
    const badge = document.createElement("span");
    badge.className = `event-badge ${info.cls}`;
    badge.textContent = info.label;
    const diagSub = document.createElement("span");
    diagSub.className = "cell-subtext";
    diagSub.textContent = row.diagnostico;
    tdTipo.append(badge, diagSub);
    tr.append(tdTipo);

    const tdMed = document.createElement("td");
    const medMain = document.createElement("span");
    medMain.className = "cell-primary";
    medMain.textContent = row.medicamento;
    const costSub = document.createElement("span");
    costSub.className = "cell-subtext";
    costSub.textContent = `$${formatNumber(row.costo_usd, 2)} USD`;
    tdMed.append(medMain, costSub);
    tr.append(tdMed);

    sanitariosTableBody.append(tr);
  }
}

export async function loadCampoHistory() {
  if (!pesajesTableBody || !sanitariosTableBody) return;
  const onlySelected = historyScopeSelect?.value === "seleccionado" && selectedAnimal;
  const qs = onlySelected ? `?id_animal=${selectedAnimal.id_animal}` : "";

  try {
    const [pesajes, sanitarios] = await Promise.all([
      request(`/api/pesajes${qs}`),
      request(`/api/sanitarios${qs}`)
    ]);
    renderPesajesHistory(pesajes);
    renderSanitariosHistory(sanitarios);
    initializedHistory = true;
  } catch (error) {
    showBanner(noticeEl, `No se pudo cargar el historial de campo: ${error.message}`, "error");
  }
}

export function onCampoSectionActivated() {
  setDefaultDates();
  if (!initializedHistory) {
    loadCampoHistory();
  }
}

export function initPesajesSaludSection({ onDataChanged } = {}) {
  onDataChangedCallback = onDataChanged || null;
  setDefaultDates();

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runAnimalSearch(searchInput.value), 220);
    });
    searchInput.addEventListener("focus", () => {
      runAnimalSearch(searchInput.value);
    });
  }

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".animal-search-box")) {
      hideDropdown();
    }
  });

  if (clearAnimalBtn) {
    clearAnimalBtn.addEventListener("click", clearSelectedAnimal);
  }

  if (historyScopeSelect) {
    historyScopeSelect.addEventListener("change", loadCampoHistory);
  }

  if (pesajeForm) {
    pesajeForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!selectedAnimal || ESTADOS_BLOQUEADOS.has(selectedAnimal.estado)) return;
      clearBanner(noticeEl);
      pesajeSubmitBtn.disabled = true;

      const values = Object.fromEntries(new FormData(pesajeForm));
      try {
        await request("/api/pesajes", {
          method: "POST",
          body: JSON.stringify({
            id_animal: selectedAnimal.id_animal,
            fecha_pesaje: values.fecha_pesaje,
            peso_kg: Number(values.peso_kg),
            condicion_corporal: Number(values.condicion_corporal),
            tipo_suplemento: values.tipo_suplemento || "Ninguno"
          })
        });
        pesajeForm.elements.peso_kg.value = "";
        pesajeForm.elements.condicion_corporal.value = "";
        showBanner(
          noticeEl,
          `Pesaje guardado para ${selectedAnimal.codigo_arete}. Puedes ir a "Análisis del Hato" y pulsar "Actualizar análisis" para reflejarlo en los modelos.`,
          "success"
        );
        await selectAnimalById(selectedAnimal.id_animal, false);
        if (typeof onDataChangedCallback === "function") {
          onDataChangedCallback();
        }
      } catch (error) {
        showBanner(noticeEl, error.message, "error");
      } finally {
        pesajeSubmitBtn.disabled = !selectedAnimal;
      }
    });
  }

  if (sanitarioForm) {
    sanitarioForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!selectedAnimal || ESTADOS_BLOQUEADOS.has(selectedAnimal.estado)) return;
      clearBanner(noticeEl);
      sanitarioSubmitBtn.disabled = true;

      const values = Object.fromEntries(new FormData(sanitarioForm));
      try {
        await request("/api/sanitarios", {
          method: "POST",
          body: JSON.stringify({
            id_animal: selectedAnimal.id_animal,
            fecha_evento: values.fecha_evento,
            tipo_evento: values.tipo_evento,
            diagnostico: values.diagnostico.trim(),
            medicamento: values.medicamento.trim(),
            costo_usd: Number(values.costo_usd)
          })
        });
        sanitarioForm.elements.diagnostico.value = "";
        sanitarioForm.elements.medicamento.value = "";
        sanitarioForm.elements.costo_usd.value = "0.00";
        showBanner(
          noticeEl,
          `Evento sanitario guardado para ${selectedAnimal.codigo_arete}. Puedes pulsar "Actualizar análisis" para recalcular alertas.`,
          "success"
        );
        await selectAnimalById(selectedAnimal.id_animal, false);
        if (typeof onDataChangedCallback === "function") {
          onDataChangedCallback();
        }
      } catch (error) {
        showBanner(noticeEl, error.message, "error");
      } finally {
        sanitarioSubmitBtn.disabled = !selectedAnimal;
      }
    });
  }
}
