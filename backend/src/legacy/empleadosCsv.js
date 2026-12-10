import { parse } from "csv-parse/sync";

const normalizeHeader = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

function parseWithDelimiter(csvText, delimiter) {
  let headers = [];
  const rows = parse(csvText, {
    bom: true,
    columns: (rawHeaders) => {
      headers = rawHeaders.map(normalizeHeader);
      return headers;
    },
    delimiter,
    skip_empty_lines: true,
    trim: true,
  });
  const hasFullName = headers.some((header) =>
    ["nombre", "nombre_completo", "name", "full_name"].includes(header),
  );
  const hasSplitName = headers.includes("nombres") && headers.includes("apellidos");
  if (!hasFullName && !hasSplitName)
    throw new Error("El CSV debe incluir una columna nombre o las columnas nombres y apellidos.");
  return rows;
}

export function parseEmployeeCsv(csvText) {
  if (typeof csvText !== "string" || !csvText.trim())
    throw new Error("Selecciona un archivo CSV con datos.");
  if (Buffer.byteLength(csvText, "utf8") > 5 * 1024 * 1024)
    throw new Error("El archivo CSV no puede superar 5 MB.");

  let rows;
  let parseError;
  for (const delimiter of [",", ";"]) {
    try {
      rows = parseWithDelimiter(csvText, delimiter);
      break;
    } catch (error) {
      parseError = error;
    }
  }
  if (!rows) throw parseError || new Error("No se pudo leer el CSV.");
  if (rows.length > 1000)
    throw new Error("Una carga puede incluir como máximo 1.000 colaboradores.");

  return rows.map((row, index) => {
    const firstName = String(row.nombres || row.first_name || "").trim();
    const lastName = String(row.apellidos || row.last_name || "").trim();
    const name = String(
      row.nombre_completo || row.full_name || row.nombre || row.name ||
      [firstName, lastName].filter(Boolean).join(" "),
    ).trim();
    return {
      rowNumber: index + 2,
      name,
      firstName,
      lastName,
      document: String(row.documento || row.identificacion || row.rut || row.dni || row.document || "").trim(),
      email: String(row.correo || row.email || "").trim(),
      phone: String(row.telefono || row.celular || row.phone || "").trim(),
      area: String(row.area || row.especialidad || "").trim(),
      position: String(row.cargo || row.position || "Colaborador").trim() || "Colaborador",
      costCenterId: String(row.centro_de_costo || row.cost_center || row.costcenterid || "").trim(),
    };
  });
}