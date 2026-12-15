import { initHatoSection, loadAudit, loadHatoData, showHatoNotice } from "./hato.js";
import { syncModelosCharts, updateModelosData } from "./modelos.js";
import { getActiveSection, initNavigation, setAlertsBadge } from "./navigation.js";
import { initPesajesSaludSection, onCampoSectionActivated } from "./pesajesSalud.js";
import { initSegmentosAlertasSection, renderSegmentosAlertas } from "./segmentosAlertas.js";
import { clearBanner, formatNumber, request, showBanner } from "./utils.js";

const connectionStatus = document.querySelector("#connection-status");
const connectionLabel = document.querySelector("#connection-label");
const analyticsUpdated = document.querySelector("#analytics-updated");
const analyticsNotice = document.querySelector("#analytics-notice");
const retrainMiningButton = document.querySelector("#retrain-mining-btn");

function setConnectionStatus(message, state) {
  connectionStatus.classList.remove("is-checking", "is-ready", "is-error");
  connectionStatus.classList.add(`is-${state}`);
  connectionLabel.textContent = message;
}

function applyMiningData(data) {
  const fechaTexto = data.metadata?.fecha_ejecucion_utc
    ? new Date(data.metadata.fecha_ejecucion_utc).toLocaleString("es-EC")
    : "—";
  if (analyticsUpdated) {
    analyticsUpdated.textContent =
      `Última actualización: ${fechaTexto} · ${Number(data.metadata?.total_animales_procesados || 0).toLocaleString("es-EC")} animales consolidados`;
  }

  setAlertsBadge(data.resumen_alertas?.total || 0);
  updateModelosData(data, getActiveSection() === "modelos");
  renderSegmentosAlertas(data);
}

async function loadMiningSummary() {
  if (!analyticsUpdated) return;
  try {
    clearBanner(analyticsNotice);
    const data = await request("/api/mineria/resumen");
    applyMiningData(data);
  } catch (error) {
    analyticsUpdated.textContent = "Aún no hay un análisis cargado.";
    showBanner(analyticsNotice, error.message, "error");
  }
}

function initRetrainButton() {
  if (!retrainMiningButton) return;
  retrainMiningButton.addEventListener("click", async () => {
    clearBanner(analyticsNotice);
    retrainMiningButton.disabled = true;
    const originalLabel = retrainMiningButton.textContent;
    retrainMiningButton.textContent = "Recalculando modelos...";

    try {
      const response = await request("/api/mineria/reentrenar", { method: "POST" });
      if (response.resumen) {
        applyMiningData(response.resumen);
      } else {
        await loadMiningSummary();
      }
      const secs = formatNumber((response.duracion_ms || 0) / 1000, 1);
      showBanner(analyticsNotice, `${response.mensaje} (${secs} s)`, "success");
    } catch (error) {
      showBanner(analyticsNotice, `No se pudo recalcular el análisis: ${error.message}`, "error");
    } finally {
      retrainMiningButton.disabled = false;
      retrainMiningButton.textContent = originalLabel;
    }
  });
}

async function initialize() {
  initNavigation({
    onSectionChange(section) {
      if (section === "campo") {
        onCampoSectionActivated();
      } else if (section === "modelos") {
        requestAnimationFrame(() => syncModelosCharts(true));
      }
    }
  });
  initHatoSection();
  initPesajesSaludSection({
    onDataChanged: () => loadAudit().catch(() => {})
  });
  initSegmentosAlertasSection();
  initRetrainButton();

  if (getActiveSection() === "campo") {
    onCampoSectionActivated();
  }

  setConnectionStatus("Verificando conexión...", "checking");
  const results = await loadHatoData();
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    setConnectionStatus("Error de conexión", "error");
    showHatoNotice(`No se pudo cargar la información: ${failed.reason.message}`, "error");
    return;
  }

  setConnectionStatus("Sistema funcionando", "ready");
  showHatoNotice("Sistema funcionando correctamente. Datos cargados.", "success");
  loadMiningSummary();
}

initialize();
