import { CLUSTER_COLORS, formatNumber } from "./utils.js";

const VARIABLE_LABELS = {
  edad_dias: "Edad del animal",
  sexo: "Sexo (Macho / Hembra)",
  ganancia_diaria_promedio: "Ganancia diaria de peso",
  condicion_corporal_promedio: "Condición corporal",
  raza: "Raza",
  tipo_suplemento: "Tipo de suplemento",
  proposito: "Propósito (Leche / Carne)",
  costo_sanitario_acumulado: "Gasto veterinario acumulado",
  tipo_pasto: "Tipo de pasto del potrero",
  litros_diarios_promedio: "Producción diaria de leche",
  ultimo_peso: "Último peso registrado"
};

const MODEL_LABELS = {
  Ridge: "Regresión Lineal (Ridge)",
  RandomForestRegressor: "Bosque Aleatorio (RF)",
  GradientBoostingRegressor: "Árboles en Cadena (GB)"
};

const charts = {};
let cachedData = null;
let chartsDirty = false;

function friendlyVariableName(raw) {
  return VARIABLE_LABELS[raw] || raw.replace(/_/g, " ");
}

function friendlyModelName(raw) {
  return MODEL_LABELS[raw] || raw;
}

function destroyChart(key) {
  if (charts[key]) {
    charts[key].destroy();
    delete charts[key];
  }
}

function renderKpis(data) {
  const reg = data.modelos?.regresion_peso;
  const clu = data.modelos?.clustering_hato;
  const cal = data.calidad_datos;
  const alertas = data.resumen_alertas || { total: 0, alta: 0, media: 0 };

  if (reg?.metricas_mejor_modelo) {
    const m = reg.metricas_mejor_modelo;
    const pct = Math.max(0, Number(m.r2_test || 0) * 100);
    document.querySelector("#kpi-reg-r2").textContent = `${formatNumber(pct, 1)}%`;
    document.querySelector("#kpi-reg-detail").textContent =
      `Margen promedio ±${formatNumber(m.mae_test_kg, 1)} kg · ${friendlyModelName(reg.mejor_modelo)} (R² ${formatNumber(m.r2_test, 4)}, RMSE ${formatNumber(m.rmse_test_kg, 1)} kg)`;
  }

  if (clu) {
    const k = Number(clu.k_optimo || 0);
    document.querySelector("#kpi-clu-sil").textContent = `${k} ${k === 1 ? "grupo" : "grupos"}`;
    const calidadTexto =
      Number(clu.silhouette_score) >= 0.5
        ? "Separación clara entre perfiles"
        : "Separación moderada entre perfiles";
    document.querySelector("#kpi-clu-detail").textContent =
      `${calidadTexto} · Índice de separación ${formatNumber(clu.silhouette_score, 4)} (Silueta K-Means)`;
  }

  if (cal) {
    const nulos = Number(cal.nulos?.total_celdas_nulas || 0);
    const outCrudos = Number(cal.outliers?.total_outliers_p01_p99_crudos || 0);
    document.querySelector("#kpi-etl-quality").textContent = `${nulos.toLocaleString("es-EC")} datos`;
    document.querySelector("#kpi-etl-detail").textContent =
      `Campos vacíos (ej. sin ordeño o pesaje) completados automáticamente · ${outCrudos} valores extremos revisados (IQR/P1–P99)`;
  }

  document.querySelector("#kpi-alerts-total").textContent =
    Number(alertas.total || 0).toLocaleString("es-EC");
  document.querySelector("#kpi-alerts-detail").textContent =
    `${alertas.alta || 0} prioridad alta · ${alertas.media || 0} prioridad media · ${reg?.animales_sin_pesaje_estimados ?? 0} animales con peso estimado`;
}

function renderRegressionChart(reg) {
  const canvas = document.querySelector("#chart-regression-models");
  const summary = document.querySelector("#regression-models-summary");
  if (!canvas || !reg?.comparativa_modelos) return;

  const entries = Object.entries(reg.comparativa_modelos);
  const labels = entries.map(([name]) => friendlyModelName(name));
  const accTest = entries.map(([, m]) => Math.max(0, Number(m.r2_test ?? 0) * 100));
  const accCv = entries.map(([, m]) => Math.max(0, Number(m.cv_r2_mean ?? 0) * 100));

  const bestMetrics = reg.metricas_mejor_modelo;
  const bestPct = Math.max(0, Number(bestMetrics?.r2_test ?? 0) * 100);
  summary.textContent =
    `Mejor opción: ${friendlyModelName(reg.mejor_modelo)} — explica el ${formatNumber(bestPct, 1)}% del peso con un margen medio de ±${formatNumber(bestMetrics?.mae_test_kg, 1)} kg ` +
    `(detalle técnico: R²=${formatNumber(bestMetrics?.r2_test, 4)}, RMSE=${formatNumber(bestMetrics?.rmse_test_kg, 2)} kg, GridSearchCV cv=5, ${reg.muestras_entrenamiento} entrenamiento / ${reg.muestras_prueba} prueba).`;

  if (typeof window.Chart !== "function") return;
  destroyChart("regression");
  charts.regression = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Precisión en animales de prueba (%)",
          data: accTest,
          backgroundColor: "#2e6443",
          borderRadius: 6
        },
        {
          label: "Estabilidad en 5 rondas de validación (%)",
          data: accCv,
          backgroundColor: "#89b79a",
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          min: 0,
          max: 100,
          title: { display: true, text: "Exactitud de la estimación (%)" }
        }
      },
      plugins: { legend: { position: "bottom" } }
    }
  });
}

function renderFeatureImportanceChart(reg) {
  const canvas = document.querySelector("#chart-feature-importance");
  const summary = document.querySelector("#feature-importance-summary");
  const items = reg?.importancia_variables?.top_variables_originales_permutacion || [];
  if (!canvas || !items.length) return;

  const topItems = items.slice(0, 8);
  const topLabel = friendlyVariableName(topItems[0].variable);
  summary.textContent =
    `Factor principal: ${topLabel} (representa el ${formatNumber(topItems[0].importancia_pct, 1)}% del peso de la decisión al estimar los kilos de cada animal).`;

  if (typeof window.Chart !== "function") return;
  destroyChart("importance");
  charts.importance = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: topItems.map((i) => friendlyVariableName(i.variable)),
      datasets: [
        {
          label: "Influencia (%)",
          data: topItems.map((i) => Number(i.importancia_pct ?? 0)),
          backgroundColor: "#244b36",
          borderRadius: 5
        }
      ]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          beginAtZero: true,
          title: { display: true, text: "Peso en la estimación (%)" }
        }
      },
      plugins: { legend: { display: false } }
    }
  });
}

function renderClustersPcaChart(clu, animalsList) {
  const canvas = document.querySelector("#chart-clusters-pca");
  const summary = document.querySelector("#clusters-pca-summary");
  if (!canvas || !clu || !Array.isArray(animalsList)) return;

  const varExp = (clu.varianza_explicada_pca_2d || []).map((v) => Number(v) * 100);
  const totalVar = varExp.reduce((acc, v) => acc + v, 0);
  const varsLegibles = (clu.variables_entrada || []).map(friendlyVariableName).join(", ");
  summary.textContent =
    `Agrupado usando: ${varsLegibles}. Este mapa resume el ${formatNumber(totalVar, 1)}% de la información del hato en 2 dimensiones (K-Means + PCA 2D).`;

  if (typeof window.Chart !== "function") return;
  const datasets = (clu.perfiles || []).map((perfil, idx) => {
    const color = CLUSTER_COLORS[idx % CLUSTER_COLORS.length];
    const points = animalsList
      .filter((a) => Number(a.cluster_id) === Number(perfil.cluster_id))
      .map((a) => ({
        x: Number(a.pca_x ?? 0),
        y: Number(a.pca_y ?? 0),
        animal: a
      }));
    return {
      label: `Grupo ${Number(perfil.cluster_id) + 1}: ${perfil.etiqueta}`,
      data: points,
      backgroundColor: `${color}bf`,
      borderColor: color,
      pointRadius: 3.5,
      pointHoverRadius: 5.5
    };
  });

  destroyChart("clustersPca");
  charts.clustersPca = new window.Chart(canvas, {
    type: "scatter",
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { title: { display: true, text: "Desarrollo y productividad general (PCA 1)" } },
        y: { title: { display: true, text: "Diferencia en salud y estado corporal (PCA 2)" } }
      },
      plugins: {
        legend: { position: "bottom" },
        tooltip: {
          callbacks: {
            label(ctx) {
              const a = ctx.raw?.animal;
              if (!a) return ctx.dataset.label;
              const pesoTxt = a.ultimo_peso != null
                ? `${formatNumber(a.ultimo_peso, 1)} kg`
                : `Est. ${formatNumber(a.peso_predicho_kg, 1)} kg`;
              return `${a.codigo_arete} (${a.raza}) · Peso: ${pesoTxt} · Edad: ${a.edad_dias} d · Gasto vet.: $${formatNumber(a.costo_sanitario_acumulado, 2)}`;
            }
          }
        }
      }
    }
  });
}

function renderElbowSilhouetteChart(clu) {
  const canvas = document.querySelector("#chart-elbow-silhouette");
  const summary = document.querySelector("#elbow-silhouette-summary");
  const titleEl = document.querySelector("#elbow-chart-title");
  const evalK = clu?.evaluacion_k || [];
  if (!canvas || !evalK.length) return;

  if (titleEl) {
    titleEl.textContent = `¿Por qué dividir el hato en ${clu.k_optimo} grupos es la mejor opción?`;
  }
  summary.textContent =
    `Al probar de 2 a 5 grupos, dividir en ${clu.k_optimo} grupos logra la separación más clara entre perfiles ` +
    `(detalle técnico: Coeficiente de Silueta = ${formatNumber(clu.silhouette_score, 4)}, Inercia = ${formatNumber(clu.inercia_optima, 0)}).`;

  if (typeof window.Chart !== "function") return;
  destroyChart("elbow");
  charts.elbow = new window.Chart(canvas, {
    type: "line",
    data: {
      labels: evalK.map((e) => `${e.k} grupos`),
      datasets: [
        {
          label: "Dispersión interna — Inercia (menor es mejor)",
          data: evalK.map((e) => Number(e.inertia ?? 0)),
          borderColor: "#316b83",
          backgroundColor: "#316b83",
          yAxisID: "yInertia",
          tension: 0.25
        },
        {
          label: "Claridad entre grupos — Silueta (mayor es mejor)",
          data: evalK.map((e) => Number(e.silhouette_score ?? 0)),
          borderColor: "#c77d2b",
          backgroundColor: "#c77d2b",
          yAxisID: "ySil",
          tension: 0.25
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        yInertia: {
          type: "linear",
          position: "left",
          title: { display: true, text: "Dispersión interna (Inercia)" }
        },
        ySil: {
          type: "linear",
          position: "right",
          min: 0,
          max: 1,
          grid: { drawOnChartArea: false },
          title: { display: true, text: "Claridad de grupos (0 a 1)" }
        }
      },
      plugins: { legend: { position: "bottom" } }
    }
  });
}

export function syncModelosCharts(isVisible) {
  if (!isVisible || !cachedData) return;
  if (chartsDirty) {
    renderRegressionChart(cachedData.modelos?.regresion_peso);
    renderFeatureImportanceChart(cachedData.modelos?.regresion_peso);
    renderClustersPcaChart(
      cachedData.modelos?.clustering_hato,
      cachedData.predicciones_animales
    );
    renderElbowSilhouetteChart(cachedData.modelos?.clustering_hato);
    chartsDirty = false;
  } else {
    for (const chart of Object.values(charts)) {
      chart.resize();
    }
  }
}

export function updateModelosData(data, isVisible) {
  cachedData = data;
  chartsDirty = true;
  renderKpis(data);
  if (isVisible) {
    requestAnimationFrame(() => syncModelosCharts(true));
  }
}
