import express from "express";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";

import generalRoutes from "./routes/general.routes.js";
import animalesRoutes from "./routes/animales.routes.js";
import campoRoutes from "./routes/campo.routes.js";
import mineriaRoutes from "./routes/mineria.routes.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve(currentDirectory, "../frontend")));

app.use("/api", generalRoutes);
app.use("/api/animales", animalesRoutes);
app.use("/api", campoRoutes);
app.use("/api/mineria", mineriaRoutes);

app.listen(PORT, () => {
  console.log(`Servidor Backend Ganadero activo en http://localhost:${PORT}`);
});
