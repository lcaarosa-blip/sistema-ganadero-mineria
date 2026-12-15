"""Pipeline ETL, preprocesamiento sin data leakage y dos modelos de minería de datos.

Fases implementadas:
1. Extracción (E): Consulta SQL con JOIN entre animales, potreros, pesajes,
   registros_sanitarios y produccion_leche para consolidar un dataset a nivel de animal.
2. Limpieza (T):
   - Diagnóstico e imputación de valores nulos (SimpleImputer mediana en numéricas;
     moda / "Ninguno" en categóricas).
   - Detección y tratamiento de outliers mediante IQR (1.5x) / percentiles (1%–99%)
     sobre peso_kg, costo_usd y litros de leche, documentando los atípicos detectados.
3. Transformación y escalado (T):
   - OneHotEncoder(handle_unknown="ignore") para raza, sexo, proposito, tipo_pasto y tipo_suplemento.
   - StandardScaler() sobre variables numéricas, encapsulado en Pipeline / ColumnTransformer
     ajustado exclusivamente sobre X_train para evitar fuga de datos (data leakage).
4. Dos Modelos de Minería de Datos:
   - Modelo 1 — Supervisado (Regresión): Predicción de peso esperado (`ultimo_peso`) comparando
     Ridge, RandomForestRegressor y GradientBoostingRegressor con train_test_split(test_size=0.2,
     random_state=42) y GridSearchCV(cv=5). Calcula R², RMSE, MAE e importancia de variables.
   - Modelo 2 — No Supervisado (Clustering): Segmentación gerencial con KMeans sobre peso,
     edad, condición corporal, costo sanitario y producción lechera, evaluando k ∈ {2, 3, 4, 5}
     mediante método del codo (inercia) y Coeficiente de Silueta (Silhouette Score).
5. Carga (L):
   - Exporta `mineria/resultados_mineria.json` (métricas, clústeres, importancia de variables,
     predicciones y alertas tempranas accionables), serializa pipelines con joblib e inserta
     el resumen en la tabla auxiliar `resultados_mineria`.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import joblib
import mysql.connector
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.cluster import KMeans
from sklearn.compose import ColumnTransformer
from sklearn.decomposition import PCA
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.metrics import (
    mean_absolute_error,
    r2_score,
    root_mean_squared_error,
    silhouette_score,
)
from sklearn.model_selection import GridSearchCV, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

# Asegurar salida UTF-8 en Windows cuando se ejecuta desde Node.js o consola cp1252
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent
DEFAULT_JSON_PATH = BASE_DIR / "resultados_mineria.json"
DEFAULT_MODELS_PATH = BASE_DIR / "modelos_entrenados.joblib"

NUMERIC_BASE_COLUMNS = [
    "edad_dias",
    "ultimo_peso",
    "ganancia_diaria_promedio",
    "condicion_corporal_promedio",
    "costo_sanitario_acumulado",
    "litros_diarios_promedio",
]

CLUSTERING_FEATURES = [
    "ultimo_peso",
    "edad_dias",
    "condicion_corporal_promedio",
    "costo_sanitario_acumulado",
    "litros_diarios_promedio",
]

OUTLIER_CONTROLLED_COLUMNS = [
    "ultimo_peso",
    "costo_sanitario_acumulado",
    "litros_diarios_promedio",
    "ganancia_diaria_promedio",
]

CATEGORICAL_MODE_COLUMNS = ["raza", "sexo", "proposito", "tipo_pasto"]
CATEGORICAL_NONE_COLUMNS = ["tipo_suplemento"]

# =============================================================================
# CONSULTAS SQL (EXTRACCION)
# =============================================================================

QUERY_TABLA_ANALITICA = """
WITH fecha_ref AS (
    SELECT GREATEST(
        CURDATE(),
        COALESCE((SELECT MAX(fecha_pesaje) FROM pesajes), CURDATE()),
        COALESCE((SELECT MAX(fecha_evento) FROM registros_sanitarios), CURDATE()),
        COALESCE((SELECT MAX(fecha_ordeno) FROM produccion_leche), CURDATE()),
        COALESCE((SELECT MAX(fecha_nacimiento) FROM animales), CURDATE())
    ) AS fecha_corte
),
pesajes_ordenados AS (
    SELECT
        id_animal,
        fecha_pesaje,
        peso_kg,
        condicion_corporal,
        tipo_suplemento,
        ROW_NUMBER() OVER (PARTITION BY id_animal ORDER BY fecha_pesaje ASC, id_pesaje ASC) AS rn_primero,
        ROW_NUMBER() OVER (PARTITION BY id_animal ORDER BY fecha_pesaje DESC, id_pesaje DESC) AS rn_ultimo
    FROM pesajes
),
pesajes_resumen AS (
    SELECT
        id_animal,
        COUNT(*) AS num_pesajes,
        MAX(CASE WHEN rn_ultimo = 1 THEN peso_kg END) AS ultimo_peso,
        MAX(CASE WHEN rn_ultimo = 1 THEN fecha_pesaje END) AS fecha_ultimo_pesaje,
        MAX(CASE WHEN rn_ultimo = 1 THEN tipo_suplemento END) AS tipo_suplemento,
        MAX(CASE WHEN rn_primero = 1 THEN peso_kg END) AS primer_peso,
        MAX(CASE WHEN rn_primero = 1 THEN fecha_pesaje END) AS fecha_primer_pesaje,
        AVG(condicion_corporal) AS condicion_corporal_promedio,
        CASE
            WHEN DATEDIFF(
                MAX(CASE WHEN rn_ultimo = 1 THEN fecha_pesaje END),
                MAX(CASE WHEN rn_primero = 1 THEN fecha_pesaje END)
            ) > 0
            THEN (
                MAX(CASE WHEN rn_ultimo = 1 THEN peso_kg END)
                - MAX(CASE WHEN rn_primero = 1 THEN peso_kg END)
            ) / DATEDIFF(
                MAX(CASE WHEN rn_ultimo = 1 THEN fecha_pesaje END),
                MAX(CASE WHEN rn_primero = 1 THEN fecha_pesaje END)
            )
            ELSE NULL
        END AS ganancia_diaria_promedio
    FROM pesajes_ordenados
    GROUP BY id_animal
),
sanitarios_resumen AS (
    SELECT
        id_animal,
        COUNT(*) AS num_eventos_sanitarios,
        SUM(costo_usd) AS costo_sanitario_acumulado,
        SUM(CASE WHEN tipo_evento = 'Enfermedad' THEN 1 ELSE 0 END) AS num_enfermedades
    FROM registros_sanitarios
    GROUP BY id_animal
),
leche_resumen AS (
    SELECT
        id_animal,
        COUNT(*) AS num_ordenos,
        AVG(litros_manana + litros_tarde) AS litros_diarios_promedio
    FROM produccion_leche
    GROUP BY id_animal
)
SELECT
    a.id_animal,
    a.codigo_arete,
    a.nombre_alias,
    a.raza,
    a.sexo,
    a.fecha_nacimiento,
    GREATEST(DATEDIFF(fr.fecha_corte, a.fecha_nacimiento), 0) AS edad_dias,
    a.proposito,
    a.estado,
    p.id_potrero,
    p.nombre_potrero,
    p.tipo_pasto,
    p.hectareas AS hectareas_potrero,
    p.capacidad_maxima AS capacidad_potrero,
    COALESCE(pr.num_pesajes, 0) AS num_pesajes,
    pr.ultimo_peso,
    pr.ganancia_diaria_promedio,
    pr.condicion_corporal_promedio,
    pr.tipo_suplemento,
    COALESCE(sr.num_eventos_sanitarios, 0) AS num_eventos_sanitarios,
    COALESCE(sr.num_enfermedades, 0) AS num_enfermedades,
    COALESCE(sr.costo_sanitario_acumulado, 0.0) AS costo_sanitario_acumulado,
    COALESCE(lr.num_ordenos, 0) AS num_ordenos,
    lr.litros_diarios_promedio
FROM animales a
CROSS JOIN fecha_ref fr
INNER JOIN potreros p ON a.id_potrero = p.id_potrero
LEFT JOIN pesajes_resumen pr ON a.id_animal = pr.id_animal
LEFT JOIN sanitarios_resumen sr ON a.id_animal = sr.id_animal
LEFT JOIN leche_resumen lr ON a.id_animal = lr.id_animal
ORDER BY a.id_animal ASC;
"""

QUERY_CONTEOS_TABLAS = """
SELECT 'potreros' AS tabla, COUNT(*) AS total FROM potreros
UNION ALL SELECT 'animales', COUNT(*) FROM animales
UNION ALL SELECT 'pesajes', COUNT(*) FROM pesajes
UNION ALL SELECT 'registros_sanitarios', COUNT(*) FROM registros_sanitarios
UNION ALL SELECT 'produccion_leche', COUNT(*) FROM produccion_leche;
"""

DDL_RESULTADOS_MINERIA = """
CREATE TABLE IF NOT EXISTS resultados_mineria (
    id_resultado INT AUTO_INCREMENT PRIMARY KEY,
    fecha_ejecucion DATETIME NOT NULL,
    total_animales INT NOT NULL,
    mejor_modelo_regresion VARCHAR(100) NOT NULL,
    r2_regresion DECIMAL(8, 4),
    rmse_regresion DECIMAL(10, 4),
    mae_regresion DECIMAL(10, 4),
    num_clusters INT NOT NULL,
    silhouette_clusters DECIMAL(8, 4),
    resumen_json LONGTEXT NOT NULL,
    INDEX idx_resultados_mineria_fecha (fecha_ejecucion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
"""


# =============================================================================
# UTILIDADES DE CONEXION Y SERIALIZACION
# =============================================================================

def cargar_entorno() -> None:
    """Carga variables de entorno desde mineria/.env (prioridad) y raíz/.env."""
    load_dotenv(BASE_DIR / ".env")
    load_dotenv(ROOT_DIR / ".env")


def conectar_bd() -> mysql.connector.MySQLConnection:
    """Abre conexión a MySQL/TiDB Cloud usando variables de entorno."""
    cargar_entorno()
    use_ssl = os.getenv("DB_SSL", "false").strip().lower() == "true"
    return mysql.connector.connect(
        host=os.getenv("DB_HOST") or "localhost",
        port=int(os.getenv("DB_PORT") or 3306),
        user=os.getenv("DB_USER") or "root",
        password=os.getenv("DB_PASSWORD", ""),
        database=os.getenv("DB_NAME") or "db_ganaderia_manabi",
        ssl_disabled=not use_ssl,
    )


def ejecutar_consulta_df(
    conn: mysql.connector.MySQLConnection, query: str
) -> pd.DataFrame:
    """Ejecuta una consulta SELECT y devuelve un DataFrame sin advertencias de SQLAlchemy."""
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(query)
        rows = cursor.fetchall()
        return pd.DataFrame(rows)
    finally:
        cursor.close()


def to_json_safe(obj: Any) -> Any:
    """Convierte recursivamente tipos NumPy, Pandas y Decimal a JSON RFC-8259 válido."""
    if obj is None:
        return None
    if isinstance(obj, dict):
        return {str(k): to_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [to_json_safe(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return [to_json_safe(v) for v in obj.tolist()]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        val = float(obj)
        return None if (math.isnan(val) or math.isinf(val)) else round(val, 4)
    if isinstance(obj, Decimal):
        val = float(obj)
        return None if (math.isnan(val) or math.isinf(val)) else round(val, 4)
    if isinstance(obj, (datetime, date, pd.Timestamp)):
        return obj.isoformat()
    if isinstance(obj, (np.bool_, bool)):
        return bool(obj)
    if pd.isna(obj):
        return None
    return obj


# =============================================================================
# TRANSFORMADOR PERSONALIZADO DE OUTLIERS (SIN DATA LEAKAGE)
# =============================================================================

class IQRPercentileClipper(BaseEstimator, TransformerMixin):
    """Recorta atípicos usando IQR (1.5x) con respaldo en percentiles 1%–99%.

    Se encapsula dentro del Pipeline y se ajusta exclusivamente sobre X_train
    para evitar data leakage, preservando NaN para el paso de SimpleImputer.
    """

    def __init__(
        self,
        method: str = "iqr",
        iqr_factor: float = 1.5,
        lower_percentile: float = 1.0,
        upper_percentile: float = 99.0,
    ) -> None:
        self.method = method
        self.iqr_factor = iqr_factor
        self.lower_percentile = lower_percentile
        self.upper_percentile = upper_percentile

    def fit(self, X: Any, y: Any = None) -> "IQRPercentileClipper":
        if hasattr(X, "columns"):
            self.feature_names_in_ = np.asarray(X.columns, dtype=object)
        arr = np.asarray(X, dtype=float)
        if arr.ndim == 1:
            arr = arr.reshape(-1, 1)

        self.n_features_in_ = arr.shape[1]
        lowers: list[float] = []
        uppers: list[float] = []

        for col_idx in range(arr.shape[1]):
            col = arr[:, col_idx]
            valid = col[np.isfinite(col)]
            if valid.size == 0:
                lowers.append(-np.inf)
                uppers.append(np.inf)
                continue

            if self.method == "percentile":
                low, high = np.percentile(
                    valid, [self.lower_percentile, self.upper_percentile]
                )
            else:
                q1, q3 = np.percentile(valid, [25.0, 75.0])
                iqr = q3 - q1
                if iqr > 0:
                    low = q1 - self.iqr_factor * iqr
                    high = q3 + self.iqr_factor * iqr
                else:
                    low, high = np.percentile(
                        valid, [self.lower_percentile, self.upper_percentile]
                    )

            lowers.append(float(low))
            uppers.append(float(high))

        self.lower_bounds_ = np.asarray(lowers, dtype=float)
        self.upper_bounds_ = np.asarray(uppers, dtype=float)
        return self

    def transform(self, X: Any) -> np.ndarray:
        arr = np.asarray(X, dtype=float).copy()
        if arr.ndim == 1:
            arr = arr.reshape(-1, 1)

        clipped_counts = np.zeros(arr.shape[1], dtype=int)
        for col_idx in range(arr.shape[1]):
            col = arr[:, col_idx]
            finite_mask = np.isfinite(col)
            if not np.any(finite_mask):
                continue
            low = self.lower_bounds_[col_idx]
            high = self.upper_bounds_[col_idx]
            outside = finite_mask & ((col < low) | (col > high))
            clipped_counts[col_idx] = int(np.sum(outside))
            arr[finite_mask, col_idx] = np.clip(col[finite_mask], low, high)

        self.last_clipped_counts_ = clipped_counts
        return arr

    def get_feature_names_out(self, input_features: Any = None) -> np.ndarray:
        if input_features is not None:
            return np.asarray(input_features, dtype=object)
        if hasattr(self, "feature_names_in_"):
            return np.asarray(self.feature_names_in_, dtype=object)
        return np.asarray(
            [f"x{i}" for i in range(self.n_features_in_)], dtype=object
        )


# =============================================================================
# FASE 1: EXTRACCION (E)
# =============================================================================

def extraer_datos(
    conn: mysql.connector.MySQLConnection,
) -> tuple[pd.DataFrame, dict[str, pd.Series], dict[str, int]]:
    """Extrae la tabla analítica consolidada por animal y series crudas de auditoría."""
    df_analitica = ejecutar_consulta_df(conn, QUERY_TABLA_ANALITICA)
    if df_analitica.empty:
        raise RuntimeError(
            "La consulta analítica devolvió 0 filas. Verifica que la BD esté poblada."
        )

    columnas_numericas_cast = [
        "id_animal",
        "id_potrero",
        "edad_dias",
        "hectareas_potrero",
        "capacidad_potrero",
        "num_pesajes",
        "ultimo_peso",
        "ganancia_diaria_promedio",
        "condicion_corporal_promedio",
        "num_eventos_sanitarios",
        "num_enfermedades",
        "costo_sanitario_acumulado",
        "num_ordenos",
        "litros_diarios_promedio",
    ]
    for col in columnas_numericas_cast:
        if col in df_analitica.columns:
            df_analitica[col] = pd.to_numeric(df_analitica[col], errors="coerce")

    for col in CATEGORICAL_MODE_COLUMNS + CATEGORICAL_NONE_COLUMNS:
        if col in df_analitica.columns:
            df_analitica[col] = df_analitica[col].replace({None: np.nan, "": np.nan})

    df_pesajes_raw = ejecutar_consulta_df(conn, "SELECT peso_kg FROM pesajes")
    df_sanitarios_raw = ejecutar_consulta_df(
        conn, "SELECT costo_usd FROM registros_sanitarios"
    )
    df_leche_raw = ejecutar_consulta_df(
        conn,
        "SELECT (litros_manana + litros_tarde) AS litros_totales FROM produccion_leche",
    )

    series_crudas = {
        "pesajes.peso_kg": pd.to_numeric(
            df_pesajes_raw.get("peso_kg", pd.Series(dtype=float)), errors="coerce"
        ),
        "registros_sanitarios.costo_usd": pd.to_numeric(
            df_sanitarios_raw.get("costo_usd", pd.Series(dtype=float)), errors="coerce"
        ),
        "produccion_leche.litros_totales": pd.to_numeric(
            df_leche_raw.get("litros_totales", pd.Series(dtype=float)), errors="coerce"
        ),
    }

    df_conteos = ejecutar_consulta_df(conn, QUERY_CONTEOS_TABLAS)
    conteos_tablas = {
        str(row["tabla"]): int(row["total"]) for _, row in df_conteos.iterrows()
    }

    return df_analitica, series_crudas, conteos_tablas


# =============================================================================
# FASE 2: DIAGNOSTICO DE CALIDAD (NULOS Y OUTLIERS)
# =============================================================================

def diagnosticar_nulos(df: pd.DataFrame, columnas: list[str]) -> dict[str, Any]:
    """Documenta el conteo y porcentaje de valores nulos por columna antes de imputar."""
    total_filas = len(df)
    detalle: dict[str, Any] = {}
    total_nulos = 0

    for col in columnas:
        if col not in df.columns:
            continue
        n_nulos = int(df[col].isna().sum())
        total_nulos += n_nulos
        estrategia = (
            "SimpleImputer(strategy='median')"
            if col in NUMERIC_BASE_COLUMNS
            else (
                "SimpleImputer(strategy='constant', fill_value='Ninguno')"
                if col in CATEGORICAL_NONE_COLUMNS
                else "SimpleImputer(strategy='most_frequent')"
            )
        )
        detalle[col] = {
            "nulos": n_nulos,
            "porcentaje": round((n_nulos / total_filas) * 100.0, 2)
            if total_filas
            else 0.0,
            "estrategia_imputacion": estrategia,
        }

    return {
        "total_filas": total_filas,
        "total_celdas_nulas": total_nulos,
        "por_columna": detalle,
    }


def analizar_outliers_serie(serie: pd.Series) -> dict[str, Any]:
    """Detecta atípicos por método IQR (1.5x) y percentiles (1%–99%) sobre una serie."""
    valid = pd.to_numeric(serie, errors="coerce").dropna().to_numpy(dtype=float)
    n_valid = int(valid.size)
    if n_valid == 0:
        return {
            "registros_evaluados": 0,
            "outliers_iqr_total": 0,
            "outliers_iqr_bajos": 0,
            "outliers_iqr_altos": 0,
            "outliers_p01_p99_total": 0,
        }

    q1, mediana, q3 = np.percentile(valid, [25.0, 50.0, 75.0])
    iqr = float(q3 - q1)
    lim_inf_iqr = float(q1 - 1.5 * iqr)
    lim_sup_iqr = float(q3 + 1.5 * iqr)
    p01, p99 = np.percentile(valid, [1.0, 99.0])

    bajos_iqr = int(np.sum(valid < lim_inf_iqr))
    altos_iqr = int(np.sum(valid > lim_sup_iqr))
    total_iqr = bajos_iqr + altos_iqr

    bajos_p = int(np.sum(valid < p01))
    altos_p = int(np.sum(valid > p99))
    total_p = bajos_p + altos_p

    return {
        "registros_evaluados": n_valid,
        "minimo": float(np.min(valid)),
        "q1": float(q1),
        "mediana": float(mediana),
        "q3": float(q3),
        "maximo": float(np.max(valid)),
        "iqr": iqr,
        "limite_inferior_iqr": lim_inf_iqr,
        "limite_superior_iqr": lim_sup_iqr,
        "outliers_iqr_bajos": bajos_iqr,
        "outliers_iqr_altos": altos_iqr,
        "outliers_iqr_total": total_iqr,
        "porcentaje_outliers_iqr": round((total_iqr / n_valid) * 100.0, 2),
        "percentil_01": float(p01),
        "percentil_99": float(p99),
        "outliers_p01_p99_total": total_p,
        "porcentaje_outliers_p01_p99": round((total_p / n_valid) * 100.0, 2),
    }


def diagnosticar_outliers(
    df_analitica: pd.DataFrame, series_crudas: dict[str, pd.Series]
) -> dict[str, Any]:
    """Documenta los outliers detectados tanto en tablas crudas como en la tabla analítica."""
    nivel_crudo = {
        nombre: analizar_outliers_serie(serie)
        for nombre, serie in series_crudas.items()
    }

    columnas_analiticas_outliers = [
        "ultimo_peso",
        "costo_sanitario_acumulado",
        "litros_diarios_promedio",
        "ganancia_diaria_promedio",
    ]
    nivel_analitico = {
        col: analizar_outliers_serie(df_analitica[col])
        for col in columnas_analiticas_outliers
        if col in df_analitica.columns
    }

    return {
        "metodo_en_pipeline": "IQR (1.5x) con respaldo en percentiles 1%–99%, ajustado solo sobre X_train",
        "total_outliers_iqr_crudos": sum(
            v["outliers_iqr_total"] for v in nivel_crudo.values()
        ),
        "total_outliers_p01_p99_crudos": sum(
            v["outliers_p01_p99_total"] for v in nivel_crudo.values()
        ),
        "total_outliers_iqr_analitica": sum(
            v["outliers_iqr_total"] for v in nivel_analitico.values()
        ),
        "tablas_crudas": nivel_crudo,
        "tabla_analitica_por_animal": nivel_analitico,
    }


# =============================================================================
# FASE 3: TRANSFORMACION Y ESCALADO (COLUMN TRANSFORMER + PIPELINE)
# =============================================================================

def construir_preprocesador(
    numeric_features: list[str],
    categorical_mode_features: list[str],
    categorical_none_features: list[str],
    outlier_method: str = "iqr",
) -> ColumnTransformer:
    """Construye el ColumnTransformer reutilizable para ajustar solo sobre X_train."""
    num_con_outliers = [
        c for c in numeric_features if c in OUTLIER_CONTROLLED_COLUMNS
    ]
    num_estandar = [
        c for c in numeric_features if c not in OUTLIER_CONTROLLED_COLUMNS
    ]

    transformers: list[tuple[str, Pipeline, list[str]]] = []

    if num_con_outliers:
        transformers.append(
            (
                "num_outliers",
                Pipeline(
                    steps=[
                        (
                            "outliers",
                            IQRPercentileClipper(
                                method=outlier_method,
                                iqr_factor=1.5,
                                lower_percentile=1.0,
                                upper_percentile=99.0,
                            ),
                        ),
                        ("imputer", SimpleImputer(strategy="median")),
                        ("scaler", StandardScaler()),
                    ]
                ),
                num_con_outliers,
            )
        )

    if num_estandar:
        transformers.append(
            (
                "num_estandar",
                Pipeline(
                    steps=[
                        ("imputer", SimpleImputer(strategy="median")),
                        ("scaler", StandardScaler()),
                    ]
                ),
                num_estandar,
            )
        )

    if categorical_mode_features:
        transformers.append(
            (
                "cat_moda",
                Pipeline(
                    steps=[
                        ("imputer", SimpleImputer(strategy="most_frequent")),
                        (
                            "onehot",
                            OneHotEncoder(
                                handle_unknown="ignore", sparse_output=False
                            ),
                        ),
                    ]
                ),
                categorical_mode_features,
            )
        )

    if categorical_none_features:
        transformers.append(
            (
                "cat_ninguno",
                Pipeline(
                    steps=[
                        (
                            "imputer",
                            SimpleImputer(
                                strategy="constant", fill_value="Ninguno"
                            ),
                        ),
                        (
                            "onehot",
                            OneHotEncoder(
                                handle_unknown="ignore", sparse_output=False
                            ),
                        ),
                    ]
                ),
                categorical_none_features,
            )
        )

    return ColumnTransformer(transformers=transformers, remainder="drop")


# =============================================================================
# MODELO 1 — SUPERVISADO (REGRESION CON GridSearchCV cv=5 + FEATURE IMPORTANCE)
# =============================================================================

def _limpiar_nombre_feature(nombre_raw: str) -> str:
    """Elimina prefijos del ColumnTransformer (ej. num_outliers__edad_dias -> edad_dias)."""
    if "__" in nombre_raw:
        return nombre_raw.split("__", 1)[1]
    return nombre_raw


def extraer_importancia_variables(
    pipeline_entrenado: Pipeline,
    X_test: pd.DataFrame,
    y_test: np.ndarray,
    feature_cols: list[str],
) -> dict[str, Any]:
    """Calcula importancia de variables nativa (modelo) y por permutación sobre X_test."""
    preprocesador: ColumnTransformer = pipeline_entrenado.named_steps["preprocesador"]
    modelo = pipeline_entrenado.named_steps["modelo"]

    nombres_codificados = [
        _limpiar_nombre_feature(str(n))
        for n in preprocesador.get_feature_names_out()
    ]

    if hasattr(modelo, "feature_importances_"):
        raw_imp = np.asarray(modelo.feature_importances_, dtype=float)
        metodo_nativo = "feature_importances_"
    elif hasattr(modelo, "coef_"):
        raw_imp = np.abs(np.ravel(np.asarray(modelo.coef_, dtype=float)))
        metodo_nativo = "abs(coef_)"
    else:
        raw_imp = np.zeros(len(nombres_codificados), dtype=float)
        metodo_nativo = "no_disponible"

    suma_nativa = float(np.sum(raw_imp))
    por_feature_codificada = []
    for nombre, valor in zip(nombres_codificados, raw_imp):
        pct = (float(valor) / suma_nativa * 100.0) if suma_nativa > 0 else 0.0
        por_feature_codificada.append(
            {
                "variable": nombre,
                "importancia": float(valor),
                "importancia_pct": round(pct, 2),
            }
        )
    por_feature_codificada.sort(key=lambda item: item["importancia"], reverse=True)

    perm = permutation_importance(
        pipeline_entrenado,
        X_test,
        y_test,
        n_repeats=15,
        random_state=42,
        scoring="r2",
    )
    perm_pos = np.maximum(perm.importances_mean, 0.0)
    suma_perm = float(np.sum(perm_pos))

    por_variable_original = []
    for col, mean_imp, std_imp, pos_imp in zip(
        feature_cols, perm.importances_mean, perm.importances_std, perm_pos
    ):
        pct = (float(pos_imp) / suma_perm * 100.0) if suma_perm > 0 else 0.0
        por_variable_original.append(
            {
                "variable": col,
                "importancia_r2_media": float(mean_imp),
                "desviacion_std": float(std_imp),
                "importancia_pct": round(pct, 2),
            }
        )
    por_variable_original.sort(
        key=lambda item: item["importancia_r2_media"], reverse=True
    )

    return {
        "metodo_nativo": metodo_nativo,
        "top_variables_originales_permutacion": por_variable_original,
        "top_features_codificadas_modelo": por_feature_codificada[:15],
    }


def entrenar_regresion_peso(
    df: pd.DataFrame, outlier_method: str = "iqr"
) -> tuple[Pipeline, dict[str, Any], np.ndarray]:
    """Modelo 1 (Supervisado): Regresión de `ultimo_peso` con GridSearchCV(cv=5)."""
    df_valid = df[df["ultimo_peso"].notna()].copy()
    if len(df_valid) < 25:
        raise RuntimeError(
            f"Insuficientes animales con pesaje ({len(df_valid)}) para entrenar regresión con cv=5."
        )

    numeric_features = [c for c in NUMERIC_BASE_COLUMNS if c != "ultimo_peso"]
    cat_mode = list(CATEGORICAL_MODE_COLUMNS)
    cat_none = list(CATEGORICAL_NONE_COLUMNS)
    feature_cols = numeric_features + cat_mode + cat_none

    X = df_valid[feature_cols]
    y = df_valid["ultimo_peso"].to_numpy(dtype=float)

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42
    )

    especificaciones = {
        "Ridge": (
            Ridge(),
            {
                "modelo__alpha": [0.1, 1.0, 10.0, 50.0, 100.0],
            },
        ),
        "RandomForestRegressor": (
            RandomForestRegressor(random_state=42),
            {
                "modelo__n_estimators": [100, 200],
                "modelo__max_depth": [None, 8, 14],
                "modelo__min_samples_leaf": [1, 2, 4],
            },
        ),
        "GradientBoostingRegressor": (
            GradientBoostingRegressor(random_state=42),
            {
                "modelo__n_estimators": [100, 200],
                "modelo__learning_rate": [0.03, 0.05, 0.1],
                "modelo__max_depth": [2, 3, 4],
            },
        ),
    }

    scoring = {
        "r2": "r2",
        "neg_rmse": "neg_root_mean_squared_error",
        "neg_mae": "neg_mean_absolute_error",
    }

    resultados_candidatos: dict[str, Any] = {}
    mejor_nombre = ""
    mejor_pipeline: Pipeline | None = None
    mejor_rmse_test = float("inf")

    for nombre, (estimador, param_grid) in especificaciones.items():
        pipe = Pipeline(
            steps=[
                (
                    "preprocesador",
                    construir_preprocesador(
                        numeric_features=numeric_features,
                        categorical_mode_features=cat_mode,
                        categorical_none_features=cat_none,
                        outlier_method=outlier_method,
                    ),
                ),
                ("modelo", estimador),
            ]
        )

        # GridSearchCV (cv=5) ejecutado exclusivamente sobre X_train (sin data leakage)
        grid = GridSearchCV(
            estimator=pipe,
            param_grid=param_grid,
            cv=5,
            scoring=scoring,
            refit="neg_rmse",
            n_jobs=-1,
        )
        grid.fit(X_train, y_train)

        best_pipe: Pipeline = grid.best_estimator_
        best_idx = int(grid.best_index_)
        cv_res = grid.cv_results_

        pred_train = best_pipe.predict(X_train)
        pred_test = best_pipe.predict(X_test)

        r2_train = float(r2_score(y_train, pred_train))
        r2_test = float(r2_score(y_test, pred_test))
        rmse_test = float(root_mean_squared_error(y_test, pred_test))
        mae_test = float(mean_absolute_error(y_test, pred_test))

        mejores_params = {
            k.replace("modelo__", ""): v for k, v in grid.best_params_.items()
        }

        resultados_candidatos[nombre] = {
            "mejores_hiperparametros": mejores_params,
            "combinaciones_evaluadas": int(len(cv_res["params"])),
            "cv_folds": 5,
            "cv_r2_mean": float(cv_res["mean_test_r2"][best_idx]),
            "cv_r2_std": float(cv_res["std_test_r2"][best_idx]),
            "cv_rmse_mean_kg": float(-cv_res["mean_test_neg_rmse"][best_idx]),
            "cv_mae_mean_kg": float(-cv_res["mean_test_neg_mae"][best_idx]),
            "r2_train": r2_train,
            "r2_test": r2_test,
            "rmse_test_kg": rmse_test,
            "mae_test_kg": mae_test,
        }

        if rmse_test < mejor_rmse_test:
            mejor_rmse_test = rmse_test
            mejor_nombre = nombre
            mejor_pipeline = best_pipe

    assert mejor_pipeline is not None
    importancia = extraer_importancia_variables(
        pipeline_entrenado=mejor_pipeline,
        X_test=X_test,
        y_test=y_test,
        feature_cols=feature_cols,
    )
    predicciones_hato = mejor_pipeline.predict(df[feature_cols])

    resumen = {
        "tipo_modelo": "Supervisado — Regresión",
        "variable_objetivo": "ultimo_peso (peso_kg)",
        "estrategia_validacion": "train_test_split(test_size=0.2, random_state=42) + GridSearchCV(cv=5, refit='neg_rmse')",
        "muestras_entrenamiento": int(len(X_train)),
        "muestras_prueba": int(len(X_test)),
        "animales_sin_pesaje_estimados": int(df["ultimo_peso"].isna().sum()),
        "variables_entrada": feature_cols,
        "mejor_modelo": mejor_nombre,
        "metricas_mejor_modelo": resultados_candidatos[mejor_nombre],
        "importancia_variables": importancia,
        "comparativa_modelos": resultados_candidatos,
    }
    return mejor_pipeline, resumen, predicciones_hato


# =============================================================================
# MODELO 2 — NO SUPERVISADO (KMeans k ∈ {2,3,4,5}, CODO + SILUETA + PERFILES)
# =============================================================================

def asignar_perfiles_gerenciales(
    df_con_cluster: pd.DataFrame, k: int
) -> dict[int, dict[str, str]]:
    """Asigna etiqueta gerencial y recomendación a cada clúster según sus centroides."""
    stats = []
    for cid in range(k):
        sub = df_con_cluster[df_con_cluster["cluster_id"] == cid]
        stats.append(
            {
                "cluster_id": cid,
                "litros": float(sub["litros_diarios_promedio"].mean())
                if sub["litros_diarios_promedio"].notna().any()
                else 0.0,
                "peso": float(sub["ultimo_peso"].mean())
                if sub["ultimo_peso"].notna().any()
                else 0.0,
                "edad": float(sub["edad_dias"].mean()),
                "condicion": float(sub["condicion_corporal_promedio"].mean())
                if sub["condicion_corporal_promedio"].notna().any()
                else 3.0,
                "costo": float(sub["costo_sanitario_acumulado"].mean()),
            }
        )

    asignados: dict[int, dict[str, str]] = {}
    restantes = set(range(k))

    def get_stat(cid: int, key: str) -> float:
        return next(s[key] for s in stats if s["cluster_id"] == cid)

    # 1. Riesgo sanitario o bajo rendimiento (mayor costo sanitario acumulado)
    if restantes:
        top_riesgo = max(
            restantes,
            key=lambda cid: (get_stat(cid, "costo"), -get_stat(cid, "condicion")),
        )
        if get_stat(top_riesgo, "costo") > 0:
            asignados[top_riesgo] = {
                "etiqueta": "Riesgo sanitario o bajo rendimiento",
                "recomendacion": (
                    "Priorizar seguimiento veterinario, revisar protocolos de prevención "
                    "y evaluar condición corporal para reducir costos recurrentes."
                ),
            }
            restantes.remove(top_riesgo)

    # 2. Alto rendimiento productivo (mayor producción lechera o peso productivo)
    if restantes:
        top_prod = max(
            restantes,
            key=lambda cid: (get_stat(cid, "litros"), get_stat(cid, "peso")),
        )
        asignados[top_prod] = {
            "etiqueta": "Alto rendimiento productivo",
            "recomendacion": (
                "Mantener plan nutricional de alta energía, suplementación mineral "
                "y control periódico de ordeño y peso para sostener la productividad."
            ),
        }
        restantes.remove(top_prod)

    # 3. Crecimiento / recría saludable (menor edad promedio)
    if restantes:
        mas_joven = min(restantes, key=lambda cid: get_stat(cid, "edad"))
        asignados[mas_joven] = {
            "etiqueta": "Crecimiento / recría saludable",
            "recomendacion": (
                "Monitorear ganancia diaria de peso y calendario de vacunación "
                "para asegurar un desarrollo óptimo hacia la etapa productiva."
            ),
        }
        restantes.remove(mas_joven)

    # 4. Restantes (para k = 4 o 5)
    etiquetas_extra = [
        (
            "Engorde / alto peso corporal",
            "Evaluar punto óptimo de comercialización o ajuste de ración de engorde.",
        ),
        (
            "Hato adulto / mantenimiento",
            "Mantener rotación de potreros y controles preventivos estándar.",
        ),
    ]
    for idx, cid in enumerate(sorted(restantes)):
        titulo, rec = etiquetas_extra[min(idx, len(etiquetas_extra) - 1)]
        asignados[cid] = {"etiqueta": titulo, "recomendacion": rec}

    return asignados


def entrenar_clustering_hato(
    df: pd.DataFrame, outlier_method: str = "iqr"
) -> tuple[
    Pipeline,
    PCA,
    dict[str, Any],
    np.ndarray,
    dict[int, dict[str, str]],
    np.ndarray,
]:
    """Modelo 2 (No Supervisado): KMeans sobre 5 variables gerenciales evaluando k ∈ {2,3,4,5}."""
    if len(df) < 6:
        raise RuntimeError(
            f"Insuficientes animales ({len(df)}) para evaluar clustering en k ∈ {{2,3,4,5}}."
        )

    preprocesador = construir_preprocesador(
        numeric_features=list(CLUSTERING_FEATURES),
        categorical_mode_features=[],
        categorical_none_features=[],
        outlier_method=outlier_method,
    )
    X_trans = preprocesador.fit_transform(df[CLUSTERING_FEATURES])

    valores_k = [2, 3, 4, 5]
    evaluacion_k: list[dict[str, Any]] = []
    modelos_k: dict[int, tuple[KMeans, float]] = {}
    inercia_anterior: float | None = None

    for k in valores_k:
        km = KMeans(n_clusters=k, n_init=20, random_state=42)
        labels = km.fit_predict(X_trans)
        sil = float(silhouette_score(X_trans, labels))
        inercia = float(km.inertia_)
        reduccion_pct = (
            round(((inercia_anterior - inercia) / inercia_anterior) * 100.0, 2)
            if inercia_anterior and inercia_anterior > 0
            else None
        )
        inercia_anterior = inercia

        evaluacion_k.append(
            {
                "k": k,
                "inertia": inercia,
                "reduccion_inercia_pct": reduccion_pct,
                "silhouette_score": sil,
            }
        )
        modelos_k[k] = (km, sil)

    k_optimo = max(valores_k, key=lambda k: modelos_k[k][1])
    kmeans_optimo, silhouette_optimo = modelos_k[k_optimo]

    cluster_pipeline = Pipeline(
        steps=[("preprocesador", preprocesador), ("modelo", kmeans_optimo)]
    )
    cluster_ids = kmeans_optimo.labels_

    n_comp_pca = min(2, X_trans.shape[1], len(df))
    pca = PCA(n_components=n_comp_pca, random_state=42)
    coords_pca = pca.fit_transform(X_trans)

    df_tmp = df.copy()
    df_tmp["cluster_id"] = cluster_ids
    perfiles_info = asignar_perfiles_gerenciales(df_tmp, k_optimo)

    perfiles_clusters: list[dict[str, Any]] = []
    for cid in range(k_optimo):
        sub = df_tmp[df_tmp["cluster_id"] == cid]
        proposito_top = (
            str(sub["proposito"].mode().iloc[0])
            if not sub["proposito"].mode().empty
            else "N/A"
        )
        raza_top = (
            str(sub["raza"].mode().iloc[0])
            if not sub["raza"].mode().empty
            else "N/A"
        )
        perfiles_clusters.append(
            {
                "cluster_id": cid,
                "etiqueta": perfiles_info[cid]["etiqueta"],
                "recomendacion_gerencial": perfiles_info[cid]["recomendacion"],
                "cantidad_animales": int(len(sub)),
                "porcentaje_hato": round((len(sub) / len(df)) * 100.0, 2),
                "ultimo_peso_promedio_kg": float(sub["ultimo_peso"].mean())
                if sub["ultimo_peso"].notna().any()
                else None,
                "edad_dias_promedio": float(sub["edad_dias"].mean()),
                "condicion_corporal_promedio": float(
                    sub["condicion_corporal_promedio"].mean()
                )
                if sub["condicion_corporal_promedio"].notna().any()
                else None,
                "costo_sanitario_promedio_usd": float(
                    sub["costo_sanitario_acumulado"].mean()
                ),
                "litros_diarios_promedio": float(
                    sub["litros_diarios_promedio"].mean()
                )
                if sub["litros_diarios_promedio"].notna().any()
                else None,
                "proposito_predominante": proposito_top,
                "raza_predominante": raza_top,
            }
        )

    resumen = {
        "tipo_modelo": "No Supervisado — Agrupamiento (Clustering)",
        "algoritmo": "KMeans",
        "variables_entrada": list(CLUSTERING_FEATURES),
        "rango_k_evaluado": valores_k,
        "criterio_seleccion": "Mayor Coeficiente de Silueta (Silhouette Score) apoyado con método del codo (inercia)",
        "k_optimo": int(k_optimo),
        "silhouette_score": float(silhouette_optimo),
        "inercia_optima": float(kmeans_optimo.inertia_),
        "varianza_explicada_pca_2d": [
            float(v) for v in pca.explained_variance_ratio_.tolist()
        ],
        "evaluacion_k": evaluacion_k,
        "perfiles": perfiles_clusters,
    }
    return cluster_pipeline, pca, resumen, cluster_ids, perfiles_info, coords_pca


# =============================================================================
# FASE 5: PREDICCIONES, ALERTAS TEMPRANAS Y CARGA (L)
# =============================================================================

def construir_predicciones_y_alertas(
    df: pd.DataFrame,
    peso_predicho: np.ndarray,
    cluster_ids: np.ndarray,
    perfiles_info: dict[int, dict[str, str]],
    coords_pca: np.ndarray,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, int]]:
    """Genera registros enriquecidos por animal y alertas tempranas accionables."""
    registros: list[dict[str, Any]] = []
    alertas: list[dict[str, Any]] = []

    costos_pos = df.loc[
        df["costo_sanitario_acumulado"] > 0, "costo_sanitario_acumulado"
    ]
    umbral_costo_alto = (
        float(np.percentile(costos_pos, 75.0)) if not costos_pos.empty else 20.0
    )
    umbral_costo_alto = max(umbral_costo_alto, 15.0)

    conteo_severidad = {"alta": 0, "media": 0, "total": 0}

    for idx, (_, row) in enumerate(df.iterrows()):
        peso_real = row["ultimo_peso"]
        pred_peso = float(peso_predicho[idx])
        error_peso = float(peso_real - pred_peso) if pd.notna(peso_real) else None
        cid = int(cluster_ids[idx])
        etiqueta = perfiles_info[cid]["etiqueta"]
        estado = str(row["estado"])
        costo = float(row["costo_sanitario_acumulado"])
        cond = (
            None
            if pd.isna(row["condicion_corporal_promedio"])
            else float(row["condicion_corporal_promedio"])
        )
        num_enf = int(row["num_enfermedades"])

        registro = {
            "id_animal": int(row["id_animal"]),
            "codigo_arete": str(row["codigo_arete"]),
            "nombre_alias": None
            if pd.isna(row["nombre_alias"])
            else str(row["nombre_alias"]),
            "raza": str(row["raza"]),
            "sexo": str(row["sexo"]),
            "proposito": str(row["proposito"]),
            "estado": estado,
            "nombre_potrero": str(row["nombre_potrero"]),
            "tipo_pasto": str(row["tipo_pasto"]),
            "tipo_suplemento": "Ninguno"
            if pd.isna(row["tipo_suplemento"])
            else str(row["tipo_suplemento"]),
            "edad_dias": int(row["edad_dias"]),
            "ultimo_peso": None if pd.isna(peso_real) else float(peso_real),
            "ganancia_diaria_promedio": None
            if pd.isna(row["ganancia_diaria_promedio"])
            else float(row["ganancia_diaria_promedio"]),
            "condicion_corporal_promedio": cond,
            "costo_sanitario_acumulado": costo,
            "num_enfermedades": num_enf,
            "litros_diarios_promedio": None
            if pd.isna(row["litros_diarios_promedio"])
            else float(row["litros_diarios_promedio"]),
            "peso_predicho_kg": pred_peso,
            "error_peso_kg": error_peso,
            "cluster_id": cid,
            "cluster_etiqueta": etiqueta,
            "pca_x": float(coords_pca[idx, 0]),
            "pca_y": float(coords_pca[idx, 1]) if coords_pca.shape[1] > 1 else 0.0,
        }
        registros.append(registro)

        # Generar alertas accionables únicamente para animales Activos
        if estado != "Activo":
            continue

        motivos: list[str] = []
        acciones: list[str] = []
        severidad: str | None = None

        if error_peso is not None and error_peso <= -50.0:
            motivos.append(
                f"Peso real ({float(peso_real):.1f} kg) por debajo del esperado ({pred_peso:.1f} kg; déficit {abs(error_peso):.1f} kg)"
            )
            acciones.append("Revisar dieta energética y suplementación mineral.")
            severidad = "alta" if error_peso <= -80.0 else "media"

        if costo >= umbral_costo_alto or num_enf >= 2:
            motivos.append(
                f"Gasto sanitario elevado (${costo:.2f} USD, {num_enf} enfermedad(es))"
            )
            acciones.append("Programar evaluación veterinaria y refuerzo preventivo.")
            severidad = "alta"

        if cond is not None and cond <= 2.5:
            motivos.append(f"Condición corporal baja ({cond:.1f} / 5.0)")
            acciones.append("Aplicar desparasitación y rotar a potrero de mejor pasto.")
            severidad = "alta" if cond <= 2.0 else (severidad or "media")

        if motivos and severidad is not None:
            conteo_severidad[severidad] += 1
            conteo_severidad["total"] += 1
            alertas.append(
                {
                    "id_animal": registro["id_animal"],
                    "codigo_arete": registro["codigo_arete"],
                    "nombre_alias": registro["nombre_alias"],
                    "raza": registro["raza"],
                    "nombre_potrero": registro["nombre_potrero"],
                    "cluster_id": cid,
                    "cluster_etiqueta": etiqueta,
                    "severidad": severidad,
                    "ultimo_peso": registro["ultimo_peso"],
                    "peso_predicho_kg": pred_peso,
                    "error_peso_kg": error_peso,
                    "condicion_corporal_promedio": cond,
                    "costo_sanitario_acumulado": costo,
                    "motivo": " · ".join(motivos),
                    "accion_recomendada": " ".join(acciones),
                }
            )

    orden_sev = {"alta": 0, "media": 1}
    alertas.sort(
        key=lambda a: (
            orden_sev.get(a["severidad"], 2),
            -(a["costo_sanitario_acumulado"] or 0.0),
            (a["error_peso_kg"] if a["error_peso_kg"] is not None else 0.0),
        )
    )

    return registros, alertas, conteo_severidad


def guardar_json(payload: dict[str, Any], ruta_json: Path) -> None:
    """Exporta los resultados de minería en formato JSON listo para API/dashboard."""
    ruta_json.parent.mkdir(parents=True, exist_ok=True)
    contenido = json.dumps(
        to_json_safe(payload), ensure_ascii=False, indent=2, allow_nan=False
    )
    ruta_json.write_text(contenido, encoding="utf-8")


def guardar_en_bd(
    conn: mysql.connector.MySQLConnection,
    payload: dict[str, Any],
    fecha_ejecucion: datetime,
) -> int:
    """Crea/actualiza la tabla auxiliar `resultados_mineria` e inserta la corrida."""
    cursor = conn.cursor()
    try:
        cursor.execute(DDL_RESULTADOS_MINERIA)

        cursor.execute(
            """
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'resultados_mineria'
            """
        )
        columnas_existentes = {row[0] for row in cursor.fetchall()}

        if "mae_regresion" not in columnas_existentes:
            cursor.execute(
                "ALTER TABLE resultados_mineria ADD COLUMN mae_regresion DECIMAL(10, 4) AFTER rmse_regresion"
            )
            columnas_existentes.add("mae_regresion")

        reg = payload["modelos"]["regresion_peso"]
        clu = payload["modelos"]["clustering_hato"]
        resumen_json_str = json.dumps(
            to_json_safe(payload), ensure_ascii=False, allow_nan=False
        )

        columnas_insert = [
            "fecha_ejecucion",
            "total_animales",
            "mejor_modelo_regresion",
            "r2_regresion",
            "rmse_regresion",
            "mae_regresion",
            "num_clusters",
            "silhouette_clusters",
            "resumen_json",
        ]
        valores_insert: list[Any] = [
            fecha_ejecucion.strftime("%Y-%m-%d %H:%M:%S"),
            int(payload["metadata"]["total_animales_procesados"]),
            str(reg["mejor_modelo"]),
            round(float(reg["metricas_mejor_modelo"]["r2_test"]), 4),
            round(float(reg["metricas_mejor_modelo"]["rmse_test_kg"]), 4),
            round(float(reg["metricas_mejor_modelo"]["mae_test_kg"]), 4),
            int(clu["k_optimo"]),
            round(float(clu["silhouette_score"]), 4),
            resumen_json_str,
        ]

        if "mejor_modelo_clasificacion" in columnas_existentes:
            columnas_insert.append("mejor_modelo_clasificacion")
            valores_insert.append("N/A (2 modelos: Regresión + Clustering)")

        placeholders = ", ".join(["%s"] * len(columnas_insert))
        columnas_sql = ", ".join(columnas_insert)
        cursor.execute(
            f"INSERT INTO resultados_mineria ({columnas_sql}) VALUES ({placeholders})",
            tuple(valores_insert),
        )
        conn.commit()
        return int(cursor.lastrowid)
    finally:
        cursor.close()


# =============================================================================
# ORQUESTACION PRINCIPAL
# =============================================================================

def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Pipeline ETL y dos modelos de minería de datos ganaderos."
    )
    parser.add_argument(
        "--outlier-method",
        choices=["iqr", "percentile"],
        default="iqr",
        help="Método de recorte de outliers en el Pipeline (default: iqr).",
    )
    parser.add_argument(
        "--output-json",
        type=Path,
        default=DEFAULT_JSON_PATH,
        help=f"Ruta del JSON de salida (default: {DEFAULT_JSON_PATH}).",
    )
    parser.add_argument(
        "--output-models",
        type=Path,
        default=DEFAULT_MODELS_PATH,
        help=f"Ruta del archivo joblib de modelos (default: {DEFAULT_MODELS_PATH}).",
    )
    parser.add_argument(
        "--solo-json",
        action="store_true",
        help="Exporta solo a JSON y joblib sin escribir en la tabla resultados_mineria.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    fecha_ejecucion = datetime.now(timezone.utc)

    print("1. [Extracción] Conectando a la base de datos y construyendo tabla analítica...")
    conn = conectar_bd()
    try:
        df_analitica, series_crudas, conteos_tablas = extraer_datos(conn)
        print(
            f"   -> {len(df_analitica)} animales consolidados "
            f"(total BD: {sum(conteos_tablas.values())} registros en {len(conteos_tablas)} tablas)."
        )

        print("2. [Limpieza] Diagnosticando nulos y outliers (IQR / percentiles 1%–99%)...")
        columnas_modelo = (
            NUMERIC_BASE_COLUMNS + CATEGORICAL_MODE_COLUMNS + CATEGORICAL_NONE_COLUMNS
        )
        reporte_nulos = diagnosticar_nulos(df_analitica, columnas_modelo)
        reporte_outliers = diagnosticar_outliers(df_analitica, series_crudas)
        print(
            f"   -> Nulos detectados: {reporte_nulos['total_celdas_nulas']} celdas | "
            f"Outliers IQR crudos: {reporte_outliers['total_outliers_iqr_crudos']} | "
            f"P1–P99 crudos: {reporte_outliers['total_outliers_p01_p99_crudos']} | "
            f"IQR analítica: {reporte_outliers['total_outliers_iqr_analitica']}."
        )

        print("3. [Modelo 1 — Supervisado] Regresión de peso con GridSearchCV (cv=5)...")
        reg_pipeline, reg_resumen, peso_predicho = entrenar_regresion_peso(
            df_analitica, outlier_method=args.outlier_method
        )
        reg_m = reg_resumen["metricas_mejor_modelo"]
        top_var = reg_resumen["importancia_variables"][
            "top_variables_originales_permutacion"
        ][0]
        print(
            f"   -> Mejor modelo: {reg_resumen['mejor_modelo']} | "
            f"R2 test={reg_m['r2_test']:.4f} | RMSE={reg_m['rmse_test_kg']:.2f} kg | "
            f"MAE={reg_m['mae_test_kg']:.2f} kg | Top variable: {top_var['variable']} ({top_var['importancia_pct']}%)"
        )

        print("4. [Modelo 2 — No Supervisado] Clustering KMeans evaluando k en {2, 3, 4, 5}...")
        (
            clu_pipeline,
            pca_model,
            clu_resumen,
            cluster_ids,
            perfiles_info,
            coords_pca,
        ) = entrenar_clustering_hato(
            df_analitica, outlier_method=args.outlier_method
        )
        print(
            f"   -> k óptimo={clu_resumen['k_optimo']} | "
            f"Silhouette={clu_resumen['silhouette_score']:.4f} | "
            f"Inercia={clu_resumen['inercia_optima']:.2f}"
        )

        predicciones_animales, alertas_tempranas, resumen_alertas = (
            construir_predicciones_y_alertas(
                df=df_analitica,
                peso_predicho=peso_predicho,
                cluster_ids=cluster_ids,
                perfiles_info=perfiles_info,
                coords_pca=coords_pca,
            )
        )
        print(
            f"   -> Alertas tempranas generadas: {resumen_alertas['total']} "
            f"(alta={resumen_alertas['alta']}, media={resumen_alertas['media']})."
        )

        payload = {
            "metadata": {
                "fecha_ejecucion_utc": fecha_ejecucion.isoformat(),
                "total_animales_procesados": int(len(df_analitica)),
                "conteos_tablas_origen": conteos_tablas,
                "metodo_outliers_pipeline": args.outlier_method,
                "control_data_leakage": (
                    "ColumnTransformer (IQRPercentileClipper + SimpleImputer + "
                    "StandardScaler + OneHotEncoder) encapsulado en Pipeline y "
                    "optimizado con GridSearchCV(cv=5) exclusivamente sobre X_train."
                ),
            },
            "calidad_datos": {
                "nulos": reporte_nulos,
                "outliers": reporte_outliers,
            },
            "modelos": {
                "regresion_peso": reg_resumen,
                "clustering_hato": clu_resumen,
            },
            "resumen_alertas": resumen_alertas,
            "alertas_tempranas": alertas_tempranas[:60],
            "predicciones_animales": predicciones_animales,
        }

        print("5. [Carga] Exportando resultados a JSON, joblib y base de datos...")
        guardar_json(payload, args.output_json)
        print(f"   -> JSON exportado en: {args.output_json}")

        args.output_models.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(
            {
                "fecha_ejecucion_utc": fecha_ejecucion.isoformat(),
                "regresion_peso": reg_pipeline,
                "clustering_hato": clu_pipeline,
                "pca_2d": pca_model,
                "perfiles_clusters": perfiles_info,
            },
            args.output_models,
        )
        print(f"   -> Modelos guardados en: {args.output_models}")

        if not args.solo_json:
            id_resultado = guardar_en_bd(conn, payload, fecha_ejecucion)
            print(
                f"   -> Resultados insertados en tabla resultados_mineria (id_resultado={id_resultado})."
            )
        else:
            print("   -> Omitida inserción en BD (--solo-json activo).")

        print("Pipeline ETL y dos modelos de minería completados con éxito.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
