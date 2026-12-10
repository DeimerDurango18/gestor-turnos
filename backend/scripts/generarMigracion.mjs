/*
  Genera backend/database/migrate.sql a partir de las sentencias de esquema
  definidas en backend/src/legacy/baseDatos.js. Ejecuta:

    npm run db:migrate:generate

  Después aplica el script con un usuario administrador de SQL Server:

    sqlcmd -S .\SQLEXPRESS -E -C -I -d GestorTurnos -i backend\database\migrate.sql
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raizApi = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archivoOrigen = path.join(raizApi, "src", "legacy", "baseDatos.js");
const archivoDestino = path.join(raizApi, "database", "migrate.sql");

function splitSqlStatements(text) {
  const statements = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char === "'") {
      if (inString && text[index + 1] === "'") {
        current += "''";
        index += 2;
        continue;
      }
      inString = !inString;
      current += char;
      index++;
      continue;
    }
    if (!inString && /[A-Za-z_]/.test(char)) {
      let end = index;
      while (end < text.length && /[A-Za-z_]/.test(text[end])) end++;
      const word = text.slice(index, end);
      if (/^BEGIN$/i.test(word)) depth++;
      else if (/^END$/i.test(word)) depth = Math.max(0, depth - 1);
      current += word;
      index = end;
      continue;
    }
    current += char;
    if (!inString && char === ";" && depth === 0) {
      if (current.trim()) statements.push(current.trim());
      current = "";
    }
    index++;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const source = fs.readFileSync(archivoOrigen, "utf8");
const marker = "const SCHEMA_EXTENSION_SQL = `";
const start = source.indexOf(marker) + marker.length;
const end = source.indexOf("\n`;", start);
if (start < marker.length || end < 0) {
  throw new Error(
    "No se encontró SCHEMA_EXTENSION_SQL en backend/src/legacy/baseDatos.js.",
  );
}
const sqlText = source.slice(start, end);
const statements = splitSqlStatements(sqlText);

const header = `/*
  Migración de esquema para la base de datos GestorTurnos.

  La aplicación usa las tablas relacionales existentes (Empleados, Usuarios,
  TiposTurno, HorariosTurno, Planificaciones, AsignacionesTurno, Novedades,
  Auditoria) y agrega columnas de enlace (ExternalId) y tablas auxiliares.

  Ejecuta este script con un usuario administrador de SQL Server, por ejemplo:

    sqlcmd -S .\\SQLEXPRESS -E -C -I -d GestorTurnos -i backend\\database\\migrate.sql

  El script es idempotente: puede ejecutarse varias veces sin duplicar cambios.
*/

`;

const output =
  header +
  "SET ANSI_NULLS ON;\nSET QUOTED_IDENTIFIER ON;\nGO\n\n" +
  statements.join("\nGO\n") +
  "\nGO\n";
fs.writeFileSync(archivoDestino, output, "utf8");
console.log(
  `backend/database/migrate.sql generado con ${statements.length} sentencias.`,
);
