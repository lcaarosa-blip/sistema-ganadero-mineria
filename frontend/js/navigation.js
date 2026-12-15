const VALID_SECTIONS = new Set(["hato", "campo", "modelos", "alertas"]);

const navTabs = Array.from(document.querySelectorAll(".nav-tab[data-section]"));
const sectionPanels = Array.from(document.querySelectorAll("[data-section-panel]"));
const analyticsToolbar = document.querySelector("#analytics-toolbar");
const analyticsHeading = document.querySelector("#analytics-heading");
const navAlertsBadge = document.querySelector("#nav-alerts-badge");

let activeSection = "hato";
let changeCallback = null;

export function getActiveSection() {
  return activeSection;
}

export function setAlertsBadge(total) {
  if (!navAlertsBadge) return;
  const count = Number(total || 0);
  navAlertsBadge.textContent = count.toLocaleString("es-EC");
  navAlertsBadge.hidden = count <= 0;
}

export function setActiveSection(sectionName, updateHash = true) {
  const target = VALID_SECTIONS.has(sectionName) ? sectionName : "hato";
  activeSection = target;

  for (const tab of navTabs) {
    const isActive = tab.dataset.section === target;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  }

  for (const panel of sectionPanels) {
    panel.hidden = panel.dataset.sectionPanel !== target;
  }

  const isAnalytics = target === "modelos" || target === "alertas";
  if (analyticsToolbar) {
    analyticsToolbar.hidden = !isAnalytics;
  }
  if (analyticsHeading && isAnalytics) {
    analyticsHeading.textContent =
      target === "modelos"
        ? "Salud, Peso y Proyección del Hato"
        : "Grupos del Hato y Alertas de Campo";
  }

  if (updateHash && window.location.hash !== `#${target}`) {
    window.history.replaceState(null, "", `#${target}`);
  }

  if (typeof changeCallback === "function") {
    changeCallback(target);
  }
}

export function initNavigation({ onSectionChange } = {}) {
  changeCallback = onSectionChange || null;

  for (const tab of navTabs) {
    tab.addEventListener("click", () => {
      setActiveSection(tab.dataset.section, true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  window.addEventListener("hashchange", () => {
    const hashSection = window.location.hash.replace(/^#/, "");
    if (VALID_SECTIONS.has(hashSection)) {
      setActiveSection(hashSection, false);
    }
  });

  const initialHash = window.location.hash.replace(/^#/, "");
  setActiveSection(VALID_SECTIONS.has(initialHash) ? initialHash : "hato", false);
}
