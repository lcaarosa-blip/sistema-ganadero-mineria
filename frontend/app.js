const form = document.querySelector("#animal-form");
const codeInput = form.elements.codigo_arete;
const tableBody = document.querySelector("#animals-table");
const searchInput = document.querySelector("#search-input");
const potreroSelect = document.querySelector("#potrero-select");
const notice = document.querySelector("#notice");
const connectionStatus = document.querySelector("#connection-status");
const connectionLabel = document.querySelector("#connection-label");
const cancelEditButton = document.querySelector("#cancel-edit");
const submitButton = document.querySelector("#submit-button");
const formTitle = document.querySelector("#form-title");
const tableCount = document.querySelector("#table-count");
const paginationNav = document.querySelector("#pagination");
const pageSizeSelect = document.querySelector("#page-size-select");
const filterProposito = document.querySelector("#filter-proposito");
const filterPotrero = document.querySelector("#filter-potrero");
const filterSexo = document.querySelector("#filter-sexo");
const filterEstado = document.querySelector("#filter-estado");
const filterNacimiento = document.querySelector("#filter-nacimiento");
const filterFechaDesde = document.querySelector("#filter-fecha-desde");
const filterFechaHasta = document.querySelector("#filter-fecha-hasta");
const customDateRange = document.querySelector("#custom-date-range");
const clearFiltersButton = document.querySelector("#clear-filters");

let animals = [];
let editingAnimalId = null;
let nextAnimalCode = "";
let searchTimer;
let currentPage = 1;
let pageSize = Number(pageSizeSelect?.value) || 10;
let totalAnimals = 0;
let totalPages = 1;

async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `Error del servidor (${response.status})`);
  }
  return data;
}

function showNotice(message, type) {
  notice.textContent = message;
  notice.className = `notice visible ${type}`;
}

function clearNotice() {
  notice.textContent = "";
  notice.className = "notice";
}

function setConnectionStatus(message, state) {
  connectionStatus.classList.remove("is-checking", "is-ready", "is-error");
  connectionStatus.classList.add(`is-${state}`);
  connectionLabel.textContent = message;
}

function setCount(id, value) {
  document.querySelector(id).textContent = Number(value).toLocaleString("es-EC");
}

async function loadAudit() {
  const audit = await request("/api/auditoria");
  setCount("#total-general", audit.totalGeneral);
  for (const row of audit.desglose) {
    const target = {
      animales: "#total-animales",
      pesajes: "#total-pesajes",
      potreros: "#total-potreros"
    }[row.tabla];
    if (target) setCount(target, row.total);
  }
}

async function loadPotreros() {
  const potreros = await request("/api/potreros");
  potreroSelect.replaceChildren(new Option("Selecciona un potrero", ""));
  filterPotrero.replaceChildren(new Option("Todos los potreros", ""));
  for (const potrero of potreros) {
    potreroSelect.add(new Option(potrero.nombre_potrero, potrero.id_potrero));
    filterPotrero.add(new Option(potrero.nombre_potrero, potrero.id_potrero));
  }
}

async function loadNextAnimalCode() {
  const result = await request("/api/animales/siguiente-codigo");
  nextAnimalCode = result.codigo_arete;
  if (editingAnimalId === null) codeInput.value = nextAnimalCode;
}

function addCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";
  row.append(cell);
  return cell;
}

function displayDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("es-EC", { timeZone: "UTC" });
}

function renderAnimals() {
  tableBody.replaceChildren();

  if (totalAnimals === 0) {
    tableCount.textContent = "0 animales";
  } else {
    const start = (currentPage - 1) * pageSize + 1;
    const end = Math.min(start + animals.length - 1, totalAnimals);
    tableCount.textContent = `Mostrando ${start.toLocaleString("es-EC")}–${end.toLocaleString("es-EC")} de ${totalAnimals.toLocaleString("es-EC")} animales`;
  }

  if (!animals.length) {
    const row = document.createElement("tr");
    const cell = addCell(row, "No se encontraron animales.");
    cell.colSpan = 8;
    cell.className = "table-message";
    tableBody.append(row);
    return;
  }

  for (const animal of animals) {
    const row = document.createElement("tr");
    const identity = document.createElement("td");
    const code = document.createElement("span");
    code.className = "animal-id";
    code.textContent = animal.codigo_arete;
    const name = document.createElement("span");
    name.className = "animal-name";
    name.textContent = animal.nombre_alias || "Sin alias";
    identity.append(code, name);
    row.append(identity);

    addCell(row, animal.raza);
    addCell(row, animal.sexo === "H" ? "Hembra" : "Macho");
    addCell(row, displayDate(animal.fecha_nacimiento));
    addCell(row, animal.proposito === "Doble Proposito" ? "Doble propósito" : animal.proposito);
    addCell(row, animal.nombre_potrero);

    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge${animal.estado === "Activo" ? "" : " inactive"}`;
    badge.textContent = animal.estado || "Activo";
    statusCell.append(badge);
    row.append(statusCell);

    const actions = document.createElement("td");
    const actionGroup = document.createElement("div");
    actionGroup.className = "row-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "row-button";
    editButton.textContent = "Editar";
    editButton.addEventListener("click", () => beginEdit(animal));
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "row-button delete";
    deleteButton.textContent = "Eliminar";
    deleteButton.addEventListener("click", () => deleteAnimal(animal));
    actionGroup.append(editButton, deleteButton);
    actions.append(actionGroup);
    row.append(actions);
    tableBody.append(row);
  }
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
    button.addEventListener("click", () => goToPage(targetPage));
  }
  return button;
}

function renderPagination() {
  paginationNav.replaceChildren();

  if (totalAnimals === 0) return;

  paginationNav.append(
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
      paginationNav.append(ellipsis);
    } else {
      paginationNav.append(
        createPageButton(String(item), item, {
          active: item === currentPage,
          ariaLabel: `Página ${item}`
        })
      );
    }
  }

  paginationNav.append(
    createPageButton("Siguiente", currentPage + 1, {
      disabled: currentPage >= totalPages,
      ariaLabel: "Página siguiente"
    })
  );
}

function hasActiveFilters() {
  return Boolean(
    searchInput.value.trim() ||
    filterProposito.value ||
    filterPotrero.value ||
    filterSexo.value ||
    filterEstado.value ||
    filterNacimiento.value ||
    filterFechaDesde.value ||
    filterFechaHasta.value
  );
}

function syncFilterUI() {
  customDateRange.hidden = filterNacimiento.value !== "custom";
  clearFiltersButton.hidden = !hasActiveFilters();
}

async function goToPage(page) {
  try {
    await loadAnimals(page);
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function loadAnimals(page = currentPage) {
  syncFilterUI();
  const query = new URLSearchParams({
    page: String(page),
    limit: String(pageSize)
  });

  const search = searchInput.value.trim();
  if (search) query.set("buscar", search);
  if (filterProposito.value) query.set("proposito", filterProposito.value);
  if (filterPotrero.value) query.set("id_potrero", filterPotrero.value);
  if (filterSexo.value) query.set("sexo", filterSexo.value);
  if (filterEstado.value) query.set("estado", filterEstado.value);

  if (filterNacimiento.value === "custom") {
    if (filterFechaDesde.value) query.set("fecha_desde", filterFechaDesde.value);
    if (filterFechaHasta.value) query.set("fecha_hasta", filterFechaHasta.value);
  } else if (filterNacimiento.value) {
    query.set("nacimiento", filterNacimiento.value);
  }

  const result = await request(`/api/animales?${query}`);
  if (!result || !result.pagination) {
    throw new Error("Reinicia el servidor backend (npm start) para activar la paginación y los filtros.");
  }

  animals = result.data;
  currentPage = result.pagination.page;
  totalAnimals = result.pagination.total;
  totalPages = result.pagination.totalPages;
  renderAnimals();
  renderPagination();
}

function beginEdit(animal) {
  editingAnimalId = animal.id_animal;
  for (const [name, value] of Object.entries(animal)) {
    if (name === "fecha_nacimiento") continue;
    if (form.elements[name]) form.elements[name].value = value ?? "";
  }
  form.elements.fecha_nacimiento.value = String(animal.fecha_nacimiento).slice(0, 10);
  formTitle.textContent = "Editar animal";
  submitButton.textContent = "Guardar cambios";
  cancelEditButton.hidden = false;
  form.elements.codigo_arete.focus();
  clearNotice();
}

function resetForm() {
  editingAnimalId = null;
  form.reset();
  codeInput.value = nextAnimalCode;
  formTitle.textContent = "Agregar animal";
  submitButton.textContent = "Guardar animal";
  cancelEditButton.hidden = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearNotice();
  submitButton.disabled = true;

  const values = Object.fromEntries(new FormData(form));
  const payload = {
    ...values,
    codigo_arete: values.codigo_arete.trim(),
    nombre_alias: values.nombre_alias.trim() || null,
    raza: values.raza.trim(),
    id_potrero: Number(values.id_potrero)
  };
  const isEditing = editingAnimalId !== null;

  try {
    await request(
      isEditing ? `/api/animales/${editingAnimalId}` : "/api/animales",
      { method: isEditing ? "PUT" : "POST", body: JSON.stringify(payload) }
    );
    if (!isEditing) nextAnimalCode = "";
    resetForm();
    showNotice(isEditing ? "Animal actualizado correctamente." : "Animal registrado correctamente.", "success");
    await Promise.all([
      loadAnimals(isEditing ? currentPage : 1),
      loadAudit(),
      ...(!isEditing ? [loadNextAnimalCode()] : [])
    ]);
  } catch (error) {
    showNotice(error.message, "error");
  } finally {
    submitButton.disabled = false;
  }
});

cancelEditButton.addEventListener("click", resetForm);

async function applyFilters() {
  try {
    await loadAnimals(1);
  } catch (error) {
    showNotice(error.message, "error");
  }
}

searchInput.addEventListener("input", () => {
  syncFilterUI();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFilters, 250);
});

for (const control of [
  filterProposito,
  filterPotrero,
  filterSexo,
  filterEstado,
  filterFechaDesde,
  filterFechaHasta
]) {
  control.addEventListener("change", applyFilters);
}

filterNacimiento.addEventListener("change", () => {
  if (filterNacimiento.value !== "custom") {
    filterFechaDesde.value = "";
    filterFechaHasta.value = "";
  }
  syncFilterUI();
  applyFilters();
});

clearFiltersButton.addEventListener("click", () => {
  searchInput.value = "";
  filterProposito.value = "";
  filterPotrero.value = "";
  filterSexo.value = "";
  filterEstado.value = "";
  filterNacimiento.value = "";
  filterFechaDesde.value = "";
  filterFechaHasta.value = "";
  syncFilterUI();
  applyFilters();
});

pageSizeSelect.addEventListener("change", () => {
  pageSize = Number(pageSizeSelect.value) || 10;
  applyFilters();
});

async function deleteAnimal(animal) {
  const confirmed = window.confirm(`¿Eliminar el animal ${animal.codigo_arete}?`);
  if (!confirmed) return;

  try {
    await request(`/api/animales/${animal.id_animal}`, { method: "DELETE" });
    showNotice("Animal eliminado correctamente.", "success");
    await Promise.all([loadAnimals(currentPage), loadAudit()]);
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function initialize() {
  setConnectionStatus("Verificando conexión...", "checking");
  const results = await Promise.allSettled([
    loadAudit(),
    loadPotreros(),
    loadAnimals(),
    loadNextAnimalCode()
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    setConnectionStatus("Error de conexión", "error");
    showNotice(`No se pudo cargar la información: ${failed.reason.message}`, "error");
    return;
  }

  setConnectionStatus("Sistema funcionando", "ready");
  showNotice("Sistema funcionando correctamente. Datos cargados.", "success");
}

initialize();
