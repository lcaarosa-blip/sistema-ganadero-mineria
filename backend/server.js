import express from "express";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "./db.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

async function getNextAnimalCode() {
  const [rows] = await pool.query(`
    SELECT GREATEST(
      (SELECT COALESCE(MAX(id_animal), 0) + 1 FROM animales),
      (SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(codigo_arete, '-', -1) AS UNSIGNED)), 0) + 1
       FROM animales
       WHERE codigo_arete REGEXP '^EC-MAN-[0-9]+$')
    ) AS siguiente
  `);
  return `EC-MAN-${String(rows[0].siguiente).padStart(4, "0")}`;
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve(currentDirectory, "../frontend")));

// ==========================================
// 1. AUDITORÍA Y CONTEOS EN VIVO (Rúbrica)
// ==========================================
app.get("/api/auditoria", async (req, res) => {
  try {
    const [conteos] = await pool.query(`
      SELECT 'potreros' AS tabla, COUNT(*) AS total FROM potreros
      UNION ALL SELECT 'animales', COUNT(*) FROM animales
      UNION ALL SELECT 'pesajes', COUNT(*) FROM pesajes
      UNION ALL SELECT 'registros_sanitarios', COUNT(*) FROM registros_sanitarios
      UNION ALL SELECT 'produccion_leche', COUNT(*) FROM produccion_leche
    `);
    const totalGeneral = conteos.reduce((acc, row) => acc + Number(row.total), 0);
    res.json({ totalGeneral, desglose: conteos });
  } catch (error) {
    res.status(500).json({ error: "Error al obtener auditoría: " + error.message });
  }
});

// ==========================================
// 2. POTREROS (Para llenar selectores en UI)
// ==========================================
app.get("/api/potreros", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM potreros ORDER BY nombre_potrero ASC");
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 3. CRUD COMPLETO DE ANIMALES
// ==========================================

app.get("/api/animales/siguiente-codigo", async (req, res) => {
  try {
    res.json({ codigo_arete: await getNextAnimalCode() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// READ: Listar animales (con filtros combinables y paginación)
app.get("/api/animales", async (req, res) => {
  try {
    const buscar = String(req.query.buscar || "").trim();
    const proposito = String(req.query.proposito || "").trim();
    const sexo = String(req.query.sexo || "").trim();
    const estado = String(req.query.estado || "").trim();
    const nacimiento = String(req.query.nacimiento || "").trim();
    const fechaDesde = String(req.query.fecha_desde || "").trim();
    const fechaHasta = String(req.query.fecha_hasta || "").trim();
    const idPotrero = Number.parseInt(req.query.id_potrero, 10);

    const requestedPage = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));

    const conditions = [];
    const filterParams = [];

    if (buscar) {
      conditions.push(
        "(animales.codigo_arete LIKE ? OR animales.raza LIKE ? OR animales.nombre_alias LIKE ?)"
      );
      filterParams.push(`%${buscar}%`, `%${buscar}%`, `%${buscar}%`);
    }
    if (["Leche", "Carne", "Doble Proposito"].includes(proposito)) {
      conditions.push("animales.proposito = ?");
      filterParams.push(proposito);
    }
    if (["M", "H"].includes(sexo)) {
      conditions.push("animales.sexo = ?");
      filterParams.push(sexo);
    }
    if (["Activo", "Vendido", "Descartado", "Fallecido"].includes(estado)) {
      conditions.push("animales.estado = ?");
      filterParams.push(estado);
    }
    if (Number.isInteger(idPotrero) && idPotrero > 0) {
      conditions.push("animales.id_potrero = ?");
      filterParams.push(idPotrero);
    }

    const birthPresets = {
      "3m": "animales.fecha_nacimiento >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)",
      "6m": "animales.fecha_nacimiento >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)",
      "12m": "animales.fecha_nacimiento >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)",
      gt1y: "animales.fecha_nacimiento < DATE_SUB(CURDATE(), INTERVAL 1 YEAR)",
      gt2y: "animales.fecha_nacimiento < DATE_SUB(CURDATE(), INTERVAL 2 YEAR)"
    };
    if (birthPresets[nacimiento]) {
      conditions.push(birthPresets[nacimiento]);
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (datePattern.test(fechaDesde)) {
      conditions.push("animales.fecha_nacimiento >= ?");
      filterParams.push(fechaDesde);
    }
    if (datePattern.test(fechaHasta)) {
      conditions.push("animales.fecha_nacimiento <= ?");
      filterParams.push(fechaHasta);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total FROM animales ${whereClause}`,
      filterParams
    );
    const total = Number(countRow.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * limit;

    const [rows] = await pool.query(
      `SELECT animales.*, potreros.nombre_potrero
       FROM animales
       INNER JOIN potreros ON animales.id_potrero = potreros.id_potrero
       ${whereClause}
       ORDER BY animales.id_animal DESC
       LIMIT ? OFFSET ?`,
      [...filterParams, limit, offset]
    );

    res.json({
      data: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// CREATE: Registrar nuevo animal con validaciones
app.post("/api/animales", async (req, res) => {
  try {
    const { nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero } = req.body;

    // Validaciones de campos obligatorios
    if (!raza || !sexo || !fecha_nacimiento || !proposito || !id_potrero) {
      return res.status(400).json({ error: "Todos los campos obligatorios deben completarse." });
    }
    if (!["M", "H"].includes(sexo)) {
      return res.status(400).json({ error: "El sexo debe ser 'M' o 'H'." });
    }
    if (!["Leche", "Carne", "Doble Proposito"].includes(proposito)) {
      return res.status(400).json({ error: "Propósito inválido." });
    }
    if (new Date(fecha_nacimiento) > new Date()) {
      return res.status(400).json({ error: "La fecha de nacimiento no puede ser futura." });
    }

    const codigo_arete = await getNextAnimalCode();
    const [result] = await pool.query(
      `INSERT INTO animales (codigo_arete, nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        codigo_arete.trim().toUpperCase(),
        nombre_alias ? nombre_alias.trim() : null,
        raza.trim(),
        sexo,
        fecha_nacimiento,
        proposito,
        estado || "Activo",
        Number(id_potrero)
      ]
    );

    res.status(201).json({
      mensaje: "Animal registrado correctamente",
      id_animal: result.insertId,
      codigo_arete
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "El código de arete ya existe en la base de datos." });
    }
    res.status(500).json({ error: error.message });
  }
});

// UPDATE: Actualizar datos de un animal
app.put("/api/animales/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero } = req.body;

    if (!raza || !sexo || !fecha_nacimiento || !proposito || !estado || !id_potrero) {
      return res.status(400).json({ error: "Faltan campos obligatorios para actualizar." });
    }
    if (new Date(fecha_nacimiento) > new Date()) {
      return res.status(400).json({ error: "La fecha de nacimiento no puede ser futura." });
    }

    const [result] = await pool.query(
      `UPDATE animales
       SET nombre_alias = ?, raza = ?, sexo = ?, fecha_nacimiento = ?, proposito = ?, estado = ?, id_potrero = ?
       WHERE id_animal = ?`,
      [
        nombre_alias ? nombre_alias.trim() : null,
        raza.trim(),
        sexo,
        fecha_nacimiento,
        proposito,
        estado,
        Number(id_potrero),
        Number(id)
      ]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Animal no encontrado." });
    }
    res.json({ mensaje: "Animal actualizado correctamente" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe otro animal con ese código de arete." });
    }
    res.status(500).json({ error: error.message });
  }
});

// DELETE: Eliminar animal
app.delete("/api/animales/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const [result] = await pool.query("DELETE FROM animales WHERE id_animal = ?", [Number(id)]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Animal no encontrado." });
    }
    res.json({ mensaje: "Animal eliminado correctamente" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 4. REGISTRO DE PESAJES Y SALUD (Transaccional)
// ==========================================
app.get("/api/pesajes", async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT pesajes.*, animales.codigo_arete, animales.raza
      FROM pesajes
      INNER JOIN animales ON pesajes.id_animal = animales.id_animal
      ORDER BY pesajes.id_pesaje DESC LIMIT 50
    `);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/pesajes", async (req, res) => {
  try {
    const { id_animal, fecha_pesaje, peso_kg, condicion_corporal, tipo_suplemento } = req.body;
    const peso = Number(peso_kg);
    const cond = Number(condicion_corporal);

    if (!id_animal || !fecha_pesaje || isNaN(peso) || isNaN(cond)) {
      return res.status(400).json({ error: "Datos de pesaje incompletos o inválidos." });
    }
    if (peso < 15 || peso > 1500) {
      return res.status(400).json({ error: "El peso debe estar entre 15 kg y 1,500 kg." });
    }
    if (cond < 1 || cond > 5) {
      return res.status(400).json({ error: "La condición corporal debe estar entre 1 y 5." });
    }

    const [result] = await pool.query(
      "INSERT INTO pesajes (id_animal, fecha_pesaje, peso_kg, condicion_corporal, tipo_suplemento) VALUES (?, ?, ?, ?, ?)",
      [Number(id_animal), fecha_pesaje, peso, cond, tipo_suplemento || "Ninguno"]
    );
    res.status(201).json({ mensaje: "Pesaje registrado correctamente", id_pesaje: result.insertId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/sanitarios", async (req, res) => {
  try {
    const { id_animal, fecha_evento, tipo_evento, diagnostico, medicamento, costo_usd } = req.body;
    const costo = Number(costo_usd ?? 0);

    if (!id_animal || !fecha_evento || !tipo_evento || !diagnostico || !medicamento) {
      return res.status(400).json({ error: "Todos los campos sanitarios son obligatorios." });
    }
    if (isNaN(costo) || costo < 0) {
      return res.status(400).json({ error: "El costo no puede ser negativo." });
    }

    const [result] = await pool.query(
      "INSERT INTO registros_sanitarios (id_animal, fecha_evento, tipo_evento, diagnostico, medicamento, costo_usd) VALUES (?, ?, ?, ?, ?, ?)",
      [Number(id_animal), fecha_evento, tipo_evento, diagnostico.trim(), medicamento.trim(), costo]
    );
    res.status(201).json({ mensaje: "Evento sanitario registrado", id_sanitario: result.insertId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor Backend Ganadero activo en http://localhost:${PORT}`);
});
