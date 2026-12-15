import { Router } from "express";
import pool from "../db.js";

const router = Router();

router.get("/auditoria", async (req, res) => {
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

router.get("/potreros", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM potreros ORDER BY nombre_potrero ASC");
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
