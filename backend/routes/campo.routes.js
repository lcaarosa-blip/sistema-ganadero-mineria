import { Router } from "express";
import pool from "../db.js";

const router = Router();
const ESTADOS_NO_MODIFICABLES = new Set(["Fallecido", "Vendido"]);

async function validarAnimalEditable(idAnimal, accionTexto) {
  const [[animal]] = await pool.query(
    "SELECT codigo_arete, estado FROM animales WHERE id_animal = ?",
    [Number(idAnimal)]
  );
  if (!animal) {
    return { status: 404, error: "Animal no encontrado." };
  }
  if (ESTADOS_NO_MODIFICABLES.has(animal.estado)) {
    return {
      status: 409,
      error: `No se pueden ${accionTexto} para ${animal.codigo_arete} porque su estado es '${animal.estado}'.`
    };
  }
  return null;
}

router.get("/pesajes", async (req, res) => {
  try {
    const idAnimal = Number.parseInt(req.query.id_animal, 10);
    const hasFilter = Number.isInteger(idAnimal) && idAnimal > 0;
    const params = hasFilter ? [idAnimal] : [];
    const whereClause = hasFilter ? "WHERE pesajes_con_delta.id_animal = ?" : "";

    const [rows] = await pool.query(
      `WITH pesajes_con_delta AS (
         SELECT
           p.*,
           LAG(p.peso_kg) OVER (
             PARTITION BY p.id_animal
             ORDER BY p.fecha_pesaje ASC, p.id_pesaje ASC
           ) AS peso_anterior_kg
         FROM pesajes p
       )
       SELECT
         pesajes_con_delta.*,
         ROUND(pesajes_con_delta.peso_kg - pesajes_con_delta.peso_anterior_kg, 2) AS variacion_kg,
         animales.codigo_arete,
         animales.nombre_alias,
         animales.raza,
         potreros.nombre_potrero
       FROM pesajes_con_delta
       INNER JOIN animales ON pesajes_con_delta.id_animal = animales.id_animal
       INNER JOIN potreros ON animales.id_potrero = potreros.id_potrero
       ${whereClause}
       ORDER BY pesajes_con_delta.fecha_pesaje DESC, pesajes_con_delta.id_pesaje DESC
       LIMIT 50`,
      params
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/pesajes", async (req, res) => {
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

    const bloqueo = await validarAnimalEditable(id_animal, "registrar pesajes");
    if (bloqueo) {
      return res.status(bloqueo.status).json({ error: bloqueo.error });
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

router.get("/sanitarios", async (req, res) => {
  try {
    const idAnimal = Number.parseInt(req.query.id_animal, 10);
    const hasFilter = Number.isInteger(idAnimal) && idAnimal > 0;
    const params = hasFilter ? [idAnimal] : [];
    const whereClause = hasFilter ? "WHERE registros_sanitarios.id_animal = ?" : "";

    const [rows] = await pool.query(
      `SELECT
         registros_sanitarios.*,
         animales.codigo_arete,
         animales.nombre_alias,
         animales.raza,
         potreros.nombre_potrero
       FROM registros_sanitarios
       INNER JOIN animales ON registros_sanitarios.id_animal = animales.id_animal
       INNER JOIN potreros ON animales.id_potrero = potreros.id_potrero
       ${whereClause}
       ORDER BY registros_sanitarios.fecha_evento DESC, registros_sanitarios.id_sanitario DESC
       LIMIT 50`,
      params
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/sanitarios", async (req, res) => {
  try {
    const { id_animal, fecha_evento, tipo_evento, diagnostico, medicamento, costo_usd } = req.body;
    const costo = Number(costo_usd ?? 0);

    if (!id_animal || !fecha_evento || !tipo_evento || !diagnostico || !medicamento) {
      return res.status(400).json({ error: "Todos los campos sanitarios son obligatorios." });
    }
    if (isNaN(costo) || costo < 0) {
      return res.status(400).json({ error: "El costo no puede ser negativo." });
    }

    const bloqueo = await validarAnimalEditable(id_animal, "registrar eventos sanitarios");
    if (bloqueo) {
      return res.status(bloqueo.status).json({ error: bloqueo.error });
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

export default router;
