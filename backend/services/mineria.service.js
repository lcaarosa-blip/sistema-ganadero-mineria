import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import pool from "../db.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDirectory, "../..");
const miningScriptPath = path.resolve(projectRoot, "mineria/etl_modelos.py");
const miningSummaryPath = path.resolve(projectRoot, "mineria/resultados_mineria.json");
const execFileAsync = promisify(execFile);

let isRetrainingMining = false;

export function isMiningRetraining() {
  return isRetrainingMining;
}

export function miningScriptExists() {
  return fs.existsSync(miningScriptPath);
}

export function resolvePythonExecutable() {
  if (process.env.PYTHON_PATH && process.env.PYTHON_PATH.trim()) {
    return process.env.PYTHON_PATH.trim();
  }
  const candidates = [
    path.resolve(projectRoot, ".venv/Scripts/python.exe"),
    path.resolve(projectRoot, ".venv/bin/python"),
    path.resolve(projectRoot, "venv/Scripts/python.exe"),
    path.resolve(projectRoot, "venv/bin/python")
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === "win32" ? "py" : "python3";
}

export async function readMiningSummary() {
  try {
    const raw = await fs.promises.readFile(miningSummaryPath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  try {
    const [rows] = await pool.query(
      "SELECT resumen_json FROM resultados_mineria ORDER BY id_resultado DESC LIMIT 1"
    );
    if (rows.length > 0 && rows[0].resumen_json) {
      return JSON.parse(rows[0].resumen_json);
    }
  } catch {
    // La tabla auxiliar aún no existe; se generará al ejecutar el pipeline.
  }

  return null;
}

export async function retrainMiningModels() {
  isRetrainingMining = true;
  const startedAt = Date.now();
  const pythonExecutable = resolvePythonExecutable();

  try {
    const { stdout } = await execFileAsync(pythonExecutable, [miningScriptPath], {
      cwd: projectRoot,
      timeout: 180_000,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" }
    });

    const resumen = await readMiningSummary();
    return {
      duracion_ms: Date.now() - startedAt,
      ejecutable_python: pythonExecutable,
      log: stdout.trim().split(/\r?\n/).slice(-8),
      resumen
    };
  } catch (error) {
    error.pythonExecutable = pythonExecutable;
    throw error;
  } finally {
    isRetrainingMining = false;
  }
}
