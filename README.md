# Sistema de Gestión Ganadera y Minería de Datos — ASOGASINGA (Manabí)

Aplicación web full-stack y módulo de minería de datos para la gestión, auditoría y análisis predictivo de un hato bovino en Manabí, Ecuador (`db_ganaderia_manabi`).

---

## Arquitectura del Sistema

```mermaid
flowchart LR
    DB[("MySQL 8 / TiDB Cloud\ndb_ganaderia_manabi\n5 tablas + resultados_mineria")]
    PY["Módulo de Minería (Python)\nmineria/etl_modelos.py\nETL + Regresión + K-Means"]
    JSON["mineria/resultados_mineria.json\n+ modelos_entrenados.joblib"]
    API["Backend Node.js + Express\nbackend/server.js\nCRUD + /api/mineria/*"]
    UI["Frontend Web + Chart.js\nfrontend/index.html, styles.css, js/*\nGestión CRUD + Dashboard Analítico"]

    DB -->|"SQL JOIN (E)"| PY
    PY -->|"Carga (L)"| JSON
    PY -->|"INSERT resultados_mineria"| DB
    DB <-->|"mysql2/promise"| API
    JSON -->|"GET /api/mineria/resumen"| API
    API -->|"POST /api/mineria/reentrenar"| PY
    API <-->|"REST API + Estáticos"| UI
```

### Estructura del repositorio

```text
sistema-ganadero-mineria/
├── backend/
│   ├── db.js                       # Pool MySQL/TiDB configurado desde .env
│   ├── package.json                # Dependencias Node.js (express, cors, mysql2)
│   ├── server.js                   # Punto de entrada: middlewares, estáticos y montaje de rutas
│   ├── routes/
│   │   ├── general.routes.js       # GET /api/auditoria y /api/potreros
│   │   ├── animales.routes.js      # CRUD /api/animales, /siguiente-codigo y /:id/resumen-campo
│   │   ├── campo.routes.js         # GET/POST /api/pesajes y /api/sanitarios
│   │   └── mineria.routes.js       # GET /api/mineria/resumen y POST /api/mineria/reentrenar
│   └── services/
│       └── mineria.service.js      # Resolución de Python, lectura JSON/BD y ejecución del pipeline
├── database/
│   ├── 01_estructura.sql           # DDL completo (5 tablas, PK, FK, UNIQUE, INDEX)
│   └── seeder.py                   # Script de carga inicial (usa variables de entorno .env)
├── frontend/
│   ├── index.html                  # 4 secciones: Gestión del Hato, Pesajes y Salud, Análisis del Hato, Grupos y Alertas
│   ├── styles.css                  # Estilos unificados, navegación por pestañas y responsive
│   └── js/
│       ├── main.js                 # Punto de entrada, estado de conexión y reentrenamiento en vivo
│       ├── navigation.js           # Control de pestañas (#hato, #campo, #modelos, #alertas) y hash URL
│       ├── hato.js                 # Sección 1: KPIs del hato, CRUD, filtros combinables y paginación
│       ├── pesajesSalud.js         # Sección 2: Buscador de animal, ficha rápida, pesajes y vacunas/salud
│       ├── modelos.js              # Sección 3: KPIs y los 4 gráficos explicados con Chart.js
│       ├── segmentosAlertas.js     # Sección 4: Perfiles del hato y tabla de alertas/predicciones
│       └── utils.js                # Cliente HTTP (request) y helpers de formato/DOM
├── mineria/
│   ├── etl_modelos.py              # Pipeline ETL sin data leakage + 2 modelos ML
│   ├── requirements.txt            # Dependencias Python (pandas, numpy, scikit-learn, etc.)
│   └── resultados_mineria.json     # Salida generada con métricas, clústeres y alertas
├── .env.example                    # Plantilla de variables de entorno
├── .gitignore                      # Exclusiones de Git (.env, node_modules, .venv, *.joblib)
├── package.json                    # Scripts raíz (start / dev)
└── README.md                       # Documentación técnica
```

---

## Variables de Entorno

Crea un archivo `.env` en la raíz del proyecto a partir de `.env.example`:

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**Linux / macOS:**
```bash
cp .env.example .env
```

Variables soportadas:

| Variable | Ejemplo | Descripción |
| :--- | :--- | :--- |
| `DB_HOST` | `gateway01.us-east-1.prod.aws.tidbcloud.com` | Host del servidor MySQL / TiDB Cloud. |
| `DB_PORT` | `4000` | Puerto de conexión (`3306` local, `4000` TiDB Cloud). |
| `DB_USER` | `tu_usuario` | Usuario de base de datos. |
| `DB_PASSWORD` | `tu_password` | Contraseña de base de datos (nunca subir a Git). |
| `DB_NAME` | `db_ganaderia_manabi` | Nombre del esquema de base de datos. |
| `DB_SSL` | `true` | `true` para conexiones TLS en la nube; `false` en local. |
| `PORT` | `3000` | *(Opcional)* Puerto del servidor Express. |
| `PYTHON_PATH` | `.venv/Scripts/python.exe` | *(Opcional)* Ruta explícita al ejecutable Python para `/api/mineria/reentrenar`. Si se omite, el backend detecta `.venv` automáticamente. |

> **Seguridad**: `.env` está ignorado en `.gitignore`. Ni `backend/db.js`, ni `database/seeder.py`, ni `mineria/etl_modelos.py` contienen credenciales fijas en el código.

---

## Diccionario de Datos Resumido (`db_ganaderia_manabi`)

Motor `InnoDB`, codificación `utf8mb4_unicode_ci` (definido en [`database/01_estructura.sql`](database/01_estructura.sql)).

| Tabla | Clave Primaria (PK) | Claves Foráneas (FK) y Restricciones | Columnas principales |
| :--- | :--- | :--- | :--- |
| `potreros` | `id_potrero` | — | `nombre_potrero`, `tipo_pasto`, `hectareas`, `capacidad_maxima` |
| `animales` | `id_animal` | `UNIQUE(codigo_arete)` · `FK(id_potrero) → potreros` (`ON UPDATE CASCADE`) | `codigo_arete`, `nombre_alias`, `raza`, `sexo` (`M`/`H`), `fecha_nacimiento`, `proposito` (`Leche`/`Carne`/`Doble Proposito`), `estado` (`Activo`/`Vendido`/`Descartado`/`Fallecido`), `id_potrero` |
| `pesajes` | `id_pesaje` | `FK(id_animal) → animales` (`ON UPDATE/DELETE CASCADE`) · `INDEX(fecha_pesaje)` | `id_animal`, `fecha_pesaje`, `peso_kg`, `condicion_corporal`, `tipo_suplemento` |
| `registros_sanitarios` | `id_sanitario` | `FK(id_animal) → animales` (`ON UPDATE/DELETE CASCADE`) · `INDEX(fecha_evento)` | `id_animal`, `fecha_evento`, `tipo_evento`, `diagnostico`, `medicamento`, `costo_usd` |
| `produccion_leche` | `id_produccion` | `FK(id_animal) → animales` (`ON UPDATE/DELETE CASCADE`) · `UNIQUE(id_animal, fecha_ordeno)` · `INDEX(fecha_ordeno)` | `id_animal`, `fecha_ordeno`, `litros_manana`, `litros_tarde` |
| `resultados_mineria` *(auxiliar)* | `id_resultado` | `INDEX(fecha_ejecucion)` (creada automáticamente por `etl_modelos.py`) | `fecha_ejecucion`, `total_animales`, `mejor_modelo_regresion`, `r2_regresion`, `rmse_regresion`, `mae_regresion`, `num_clusters`, `silhouette_clusters`, `resumen_json` |

---

## Pipeline ETL y Modelos de Minería de Datos (`mineria/etl_modelos.py`)

1. **Extracción (E)**: Consulta SQL con CTEs y `JOIN` entre `animales`, `potreros`, `pesajes`, `registros_sanitarios` y `produccion_leche` para construir una tabla analítica consolidada por animal (`edad_dias`, `ultimo_peso`, `ganancia_diaria_promedio`, `condicion_corporal_promedio`, `costo_sanitario_acumulado`, `litros_diarios_promedio`, `raza`, `sexo`, `proposito`, `tipo_pasto`, `tipo_suplemento`).
2. **Preprocesamiento sin *data leakage* (T)**: Encapsulado en `Pipeline` + `ColumnTransformer` de `scikit-learn` y ajustado **solo sobre `X_train`**:
   - **Outliers**: Transformador personalizado `IQRPercentileClipper` (método IQR `1.5×` con respaldo en percentiles `1%–99%`) y diagnóstico documentado sobre `peso_kg`, `costo_usd` y litros de leche.
   - **Nulos**: `SimpleImputer(strategy="median")` en variables numéricas, `SimpleImputer(strategy="most_frequent")` en categóricas estructurales y `SimpleImputer(strategy="constant", fill_value="Ninguno")` en `tipo_suplemento`.
   - **Codificación y escalado**: `OneHotEncoder(handle_unknown="ignore")` y `StandardScaler()`.
3. **Modelo 1 — Supervisado (Regresión de peso)**:
   - Compara `Ridge`, `RandomForestRegressor` y `GradientBoostingRegressor` con `train_test_split(test_size=0.2, random_state=42)` + `GridSearchCV(cv=5, refit="neg_rmse")`.
   - Reporta **$R^2$, RMSE, MAE**, mejores hiperparámetros e **importancia de variables** (permutación en `X_test` + importancia nativa).
4. **Modelo 2 — No Supervisado (Clustering `KMeans`)**:
   - Segmenta el hato con `ultimo_peso`, `edad_dias`, `condicion_corporal_promedio`, `costo_sanitario_acumulado` y `litros_diarios_promedio`.
   - Evalúa $k \in \{2, 3, 4, 5\}$ por **método del codo (inercia)** y **Coeficiente de Silueta**, genera perfiles gerenciales interpretables, proyección **PCA 2D** y **alertas tempranas accionables**.
5. **Carga (L)**: Guarda `mineria/resultados_mineria.json`, serializa los modelos en `mineria/modelos_entrenados.joblib` e inserta el resumen en la tabla `resultados_mineria`.

---

## Cómo Ejecutar el Sistema

### Requisitos previos
- **Node.js** `>= 20.12`
- **Python** `>= 3.10` y `pip`
- Archivo `.env` configurado con las credenciales de la base de datos en la nube (o MySQL local).

### 1. Instalar dependencias

**Backend (Node.js):**
```bash
npm --prefix backend install
```

**Módulo de Minería (Python):**
```bash
pip install -r mineria/requirements.txt
```
*(Si usas un entorno virtual `.venv` en Windows: `.\.venv\Scripts\python.exe -m pip install -r mineria/requirements.txt`.)*

### 2. Ejecutar el pipeline ETL y modelos de minería

```bash
python mineria/etl_modelos.py
```
*(Con `.venv` en Windows: `.\.venv\Scripts\python.exe mineria/etl_modelos.py`. Usa `--solo-json` si deseas omitir la escritura en la tabla auxiliar `resultados_mineria`.)*

### 3. Levantar la aplicación (Backend + Frontend)

```bash
npm start
```

Abre **http://localhost:3000** en tu navegador:
- Parte superior: **Gestión del Hato** (CRUD de animales, búsqueda, filtros combinables, paginación y auditoría en vivo).
- Parte inferior (**Dashboard Analítico**): KPIs de los modelos, gráficos interactivos con Chart.js, perfiles gerenciales por clúster, alertas tempranas accionables y botón **Actualizar / Recalcular análisis** para reentrenar en vivo tras registrar o editar datos.

---

## Endpoints de la API

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/auditoria` | Conteos en vivo de las 5 tablas base. |
| `GET` | `/api/potreros` | Listado de potreros. |
| `GET` | `/api/animales` | Listado paginado y filtrable de animales. |
| `GET` | `/api/animales/siguiente-codigo` | Próximo código de arete correlativo. |
| `GET` | `/api/animales/:id/resumen-campo` | Ficha rápida del animal: potrero, último peso, variación y resumen sanitario. |
| `POST` / `PUT` / `DELETE` | `/api/animales[/:id]` | Crear, actualizar y eliminar animales. |
| `GET` / `POST` | `/api/pesajes` | Listar (con variación de peso y filtro `?id_animal=`) y registrar controles de peso. |
| `GET` / `POST` | `/api/sanitarios` | Listar (con filtro `?id_animal=`) y registrar vacunas y eventos sanitarios. |
| `GET` | `/api/mineria/resumen` | Devuelve `mineria/resultados_mineria.json` (con respaldo en tabla `resultados_mineria`). |
| `POST` | `/api/mineria/reentrenar` | Ejecuta `mineria/etl_modelos.py` y devuelve el análisis recalculado en vivo. |
