import { Router } from "express";
import {
  isMiningRetraining,
  miningScriptExists,
  readMiningSummary,
  retrainMiningModels
} from "../services/mineria.service.js";

const router = Router();

router.get("/resumen", async (req, res) => {
  try {
    const resumen = await readMiningSummary();
    if (!resumen) {
      return res.status(404).json({
        error:
          "Aún no existen resultados de minería. Haz clic en 'Actualizar análisis' o ejecuta mineria/etl_modelos.py."
      });
    }
    res.json(resumen);
  } catch (error) {
    res.status(500).json({ error: "Error al leer el resumen de minería: " + error.message });
  }
});

router.post("/reentrenar", async (req, res) => {
  if (isMiningRetraining()) {
    return res.status(409).json({
      error: "Ya hay un recálculo de minería en curso. Espera unos segundos."
    });
  }

  if (!miningScriptExists()) {
    return res.status(500).json({
      error: "No se encontró el script mineria/etl_modelos.py."
    });
  }

  try {
    const result = await retrainMiningModels();
    if (!result.resumen) {
      return res.status(500).json({
        error: "El pipeline finalizó pero no se encontró mineria/resultados_mineria.json."
      });
    }

    res.json({
      mensaje: "Análisis de minería recalculado y actualizado correctamente.",
      ...result
    });
  } catch (error) {
    const detalle = [error.stderr, error.stdout, error.message]
      .filter(Boolean)
      .join("\n")
      .trim()
      .slice(-1200);
    res.status(500).json({
      error: "No se pudo ejecutar el pipeline de minería de datos.",
      detalle,
      ejecutable_python: error.pythonExecutable
    });
  }
});

export default router;
