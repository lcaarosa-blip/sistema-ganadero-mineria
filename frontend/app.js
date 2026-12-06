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

let animals = [];
let editingAnimalId = null;
let nextAnimalCode = "";
let searchTimer;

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
  for (const potrero of potreros) {
    potreroSelect.add(new Option(potrero.nombre_potrero, potrero.id_potrero));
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
  tableCount.textContent = `${animals.length.toLocaleString("es-EC")} animales`;

  if (!animals.length) {
    const row = document.createElement("tr");
    const cell = addCell(row, "No se encontraron animales.");
    cell.colSpan = 7;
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

async function loadAnimals(search = "") {
  const query = new URLSearchParams({ buscar: search });
  animals = await request(`/api/animales?${query}`);
  renderAnimals();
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
      loadAnimals(searchInput.value.trim()),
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

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    try {
      await loadAnimals(searchInput.value.trim());
    } catch (error) {
      showNotice(error.message, "error");
    }
  }, 250);
});

async function deleteAnimal(animal) {
  const confirmed = window.confirm(`¿Eliminar el animal ${animal.codigo_arete}?`);
  if (!confirmed) return;

  try {
    await request(`/api/animales/${animal.id_animal}`, { method: "DELETE" });
    showNotice("Animal eliminado correctamente.", "success");
    await Promise.all([loadAnimals(searchInput.value.trim()), loadAudit()]);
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
