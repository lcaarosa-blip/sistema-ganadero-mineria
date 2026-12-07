import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [
  path.resolve(currentDirectory, "../.env"),
  path.resolve(currentDirectory, ".env")
]) {
  if (fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

const useSSL = process.env.DB_SSL === "true";

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "db_ganaderia_manabi",
  port: Number(process.env.DB_PORT) || 3306,
  ssl: useSSL
    ? {
        minVersion: "TLSv1.2",
        rejectUnauthorized: true
      }
    : undefined,
  waitForConnections: true,
  connectionLimit: 10
});

export default pool;
