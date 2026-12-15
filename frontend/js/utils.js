export const CLUSTER_COLORS = ["#2e6443", "#c77d2b", "#b84038", "#316b83", "#6f538c"];

export async function request(url, options = {}) {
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

export function showBanner(element, message, type) {
  if (!element) return;
  element.textContent = message;
  element.className = `notice visible ${type}`;
}

export function clearBanner(element) {
  if (!element) return;
  element.textContent = "";
  element.className = "notice";
}

export function setCount(selector, value) {
  const target = document.querySelector(selector);
  if (target) {
    target.textContent = Number(value).toLocaleString("es-EC");
  }
}

export function addCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";
  row.append(cell);
  return cell;
}

export function displayDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("es-EC", { timeZone: "UTC" });
}

export function formatNumber(value, decimals = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  return Number(value).toLocaleString("es-EC", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}
