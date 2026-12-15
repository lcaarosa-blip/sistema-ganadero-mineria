import { Router } from "express";
import pool from "../db.js";

const router = Router();
const ESTADOS_NO_MODIFICABLES = new Set(["Fallecido", "Vendido"]);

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

router.get("/siguiente-codigo", async (req, res) => {
  try {
    res.json({ codigo_arete: await getNextAnimalCode() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/:id/resumen-campo", async (req, res) => {
  try {
    const idAnimal = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(idAnimal) || idAnimal <= 0) {
      return res.status(400).json({ error: "Identificador de animal inválido." });
    }

    const [[animal]] = await pool.query(
      `SELECT animales.*, potreros.nombre_potrero, potreros.tipo_pasto
       FROM animales
       INNER JOIN potreros ON animales.id_potrero = potreros.id_potrero
       WHERE animales.id_animal = ?`,
      [idAnimal]
    );
    if (!animal) {
      return res.status(404).json({ error: "Animal no encontrado." });
    }

    const [ultimosPesajes] = await pool.query(
      `SELECT id_pesaje, fecha_pesaje, peso_kg, condicion_corporal, tipo_suplemento
       FROM pesajes
       WHERE id_animal = ?
       ORDER BY fecha_pesaje DESC, id_pesaje DESC
       LIMIT 2`,
      [idAnimal]
    );

    const [[resumenSanitario]] = await pool.query(
      `SELECT COUNT(*) AS total_eventos,
              COALESCE(SUM(costo_usd), 0) AS costo_acumulado,
              SUM(CASE WHEN tipo_evento = 'Vacunacion' THEN 1 ELSE 0 END) AS total_vacunas
       FROM registros_sanitarios
       WHERE id_animal = ?`,
      [idAnimal]
    );

    const [[ultimoEvento]] = await pool.query(
      `SELECT fecha_evento, tipo_evento, diagnostico, medicamento, costo_usd
       FROM registros_sanitarios
       WHERE id_animal = ?
       ORDER BY fecha_evento DESC, id_sanitario DESC
       LIMIT 1`,
      [idAnimal]
    );

    const ultimoPesaje = ultimosPesajes[0] || null;
    const penultimoPesaje = ultimosPesajes[1] || null;
    const variacionPesoKg =
      ultimoPesaje && penultimoPesaje
        ? Number((Number(ultimoPesaje.peso_kg) - Number(penultimoPesaje.peso_kg)).toFixed(2))
        : null;

    res.json({
      animal,
      ultimo_pesaje: ultimoPesaje,
      variacion_peso_kg: variacionPesoKg,
      resumen_sanitario: {
        total_eventos: Number(resumenSanitario?.total_eventos || 0),
        total_vacunas: Number(resumenSanitario?.total_vacunas || 0),
        costo_acumulado: Number(resumenSanitario?.costo_acumulado || 0),
        ultimo_evento: ultimoEvento || null
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/", async (req, res) => {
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
      pagination: { page, limit, total, totalPages }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/", async (req, res) => {
  try {
    const { nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero } = req.body;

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

router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero } = req.body;

    if (!raza || !sexo || !fecha_nacimiento || !proposito || !estado || !id_potrero) {
      return res.status(400).json({ error: "Faltan campos obligatorios para actualizar." });
    }
    if (new Date(fecha_nacimiento) > new Date()) {
      return res.status(400).json({ error: "La fecha de nacimiento no puede ser futura." });
    }

    const [[animalActual]] = await pool.query(
      "SELECT estado FROM animales WHERE id_animal = ?",
      [Number(id)]
    );
    if (!animalActual) {
      return res.status(404).json({ error: "Animal no encontrado." });
    }
    if (ESTADOS_NO_MODIFICABLES.has(animalActual.estado)) {
      return res.status(409).json({
        error: `No se puede modificar un animal en estado '${animalActual.estado}'.`
      });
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

router.delete("/:id", async (req, res) => {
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

export default router;
