// Generador mínimo de libros .xlsx sin dependencias externas.
// Escribe un ZIP (método "store") con las partes XML requeridas por Excel.

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++)
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let index = 0; index < buffer.length; index++)
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[index]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function dosDateTime() {
  // Fecha fija (2020-01-01) para que el archivo sea reproducible.
  return { time: 0, date: ((2020 - 1980) << 9) | (1 << 5) | 1 };
}

function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  const { time, date } = dosDateTime();
  let offset = 0;

  for (const file of files) {
    const nameBuffer = Buffer.from(file.name, "utf8");
    const dataBuffer = Buffer.isBuffer(file.data)
      ? file.data
      : Buffer.from(String(file.data), "utf8");
    const crc = crc32(dataBuffer);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuffer.length, 18);
    localHeader.writeUInt32LE(dataBuffer.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuffer, dataBuffer);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuffer.length, 20);
    centralHeader.writeUInt32LE(dataBuffer.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuffer);

    offset += localHeader.length + nameBuffer.length + dataBuffer.length;
  }

  const centralSize = centralParts.reduce(
    (total, part) => total + part.length,
    0,
  );
  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
  endOfCentralDirectory.writeUInt16LE(0, 4);
  endOfCentralDirectory.writeUInt16LE(0, 6);
  endOfCentralDirectory.writeUInt16LE(files.length, 8);
  endOfCentralDirectory.writeUInt16LE(files.length, 10);
  endOfCentralDirectory.writeUInt32LE(centralSize, 12);
  endOfCentralDirectory.writeUInt32LE(offset, 16);
  endOfCentralDirectory.writeUInt16LE(0, 20);

  return Buffer.concat([
    ...localParts,
    ...centralParts,
    endOfCentralDirectory,
  ]);
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnName(index) {
  let result = "";
  let current = index;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result || "A";
}

function normalizeCell(cell) {
  if (cell && typeof cell === "object" && !Array.isArray(cell) && "value" in cell)
    return { value: cell.value, style: Number(cell.style) || 0 };
  return { value: cell, style: 0 };
}

function cellXml(cell, reference, defaultStyle = 0) {
  const { value, style } = normalizeCell(cell);
  const resolvedStyle = style || defaultStyle;
  const styleAttribute = resolvedStyle ? ` s="${resolvedStyle}"` : "";
  if (value === null || value === undefined || value === "")
    return `<c r="${reference}"${styleAttribute}/>`;
  if (typeof value === "number" && Number.isFinite(value))
    return `<c r="${reference}"${styleAttribute}><v>${value}</v></c>`;
  if (typeof value === "boolean")
    return `<c r="${reference}"${styleAttribute} t="b"><v>${value ? 1 : 0}</v></c>`;
  return `<c r="${reference}"${styleAttribute} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function safeSheetName(name, index, usedNames) {
  let candidate = String(name || `Hoja ${index + 1}`)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  if (!candidate) candidate = `Hoja ${index + 1}`;
  let uniqueName = candidate;
  let suffix = 2;
  while (usedNames.has(uniqueName.toLowerCase())) {
    const suffixText = ` ${suffix++}`;
    uniqueName = `${candidate.slice(0, 31 - suffixText.length)}${suffixText}`;
  }
  usedNames.add(uniqueName.toLowerCase());
  return uniqueName;
}

function sheetXml(sheet) {
  const useRaw = sheet.mode === "raw";
  const headers = !useRaw && Array.isArray(sheet.headers) ? sheet.headers : [];
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  const columnCount = Math.max(
    1,
    sheet.columnCount || 0,
    headers.length,
    ...rows.map((row) => (Array.isArray(row) ? row.length : 0)),
  );
  const rowXml = [];
  let lastRow = 1;

  if (useRaw) {
    const rowHeights = Array.isArray(sheet.rowHeights) ? sheet.rowHeights : [];
    rows.forEach((row, rowIndex) => {
      const excelRow = rowIndex + 1;
      lastRow = excelRow;
      const rowHeight = Number(rowHeights[rowIndex]) || 0;
      const heightAttribute = rowHeight > 0 ? ` ht="${rowHeight}" customHeight="1"` : "";
      rowXml.push(
        `<row r="${excelRow}"${heightAttribute}>${(Array.isArray(row) ? row : [row])
          .map((cell, columnIndex) =>
            cellXml(cell, `${columnName(columnIndex + 1)}${excelRow}`),
          )
          .join("")}</row>`,
      );
    });
  } else {
    const titleRows = sheet.title ? 1 : 0;
    const headerRow = titleRows + 1;
    const firstDataRow = headerRow + 1;
    const lastDataRow = firstDataRow + rows.length - 1;
    lastRow = Math.max(headerRow, lastDataRow);

    if (sheet.title)
      rowXml.push(
        `<row r="1" ht="26" customHeight="1"><c r="A1" s="2" t="inlineStr"><is><t xml:space="preserve">${escapeXml(sheet.title)}</t></is></c></row>`,
      );

    if (headers.length)
      rowXml.push(
        `<row r="${headerRow}" ht="20" customHeight="1">${headers
          .map((header, index) =>
            cellXml(header, `${columnName(index + 1)}${headerRow}`, 1),
          )
          .join("")}</row>`,
      );

    rows.forEach((row, rowIndex) => {
      const excelRow = firstDataRow + rowIndex;
      rowXml.push(
        `<row r="${excelRow}">${(Array.isArray(row) ? row : [row])
          .map((value, columnIndex) =>
            cellXml(value, `${columnName(columnIndex + 1)}${excelRow}`),
          )
          .join("")}</row>`,
      );
    });
  }

  const lastColumn = columnName(columnCount);
  const dimension = `A1:${lastColumn}${Math.max(1, lastRow)}`;

  const widths = Array.isArray(sheet.widths) ? sheet.widths : [];
  const columnsXml = widths.length
    ? `<cols>${widths
        .map(
          (width, index) =>
            `<col min="${index + 1}" max="${index + 1}" width="${Number(width) || 12}" customWidth="1"/>`,
        )
        .join("")}</cols>`
    : "";

  const freezeRows = useRaw
    ? Number(sheet.freezeRows) || 0
    : (sheet.title ? 1 : 0) + (headers.length ? 1 : 0);
  const paneXml = freezeRows
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : "";

  const autoFilter =
    sheet.autoFilter !== undefined
      ? sheet.autoFilter
      : !useRaw && headers.length;
  const filterRef =
    typeof autoFilter === "string"
      ? autoFilter
      : autoFilter && headers.length
        ? `A${(sheet.title ? 1 : 0) + 1}:${lastColumn}${lastRow}`
        : null;
  const filterXml = filterRef ? `<autoFilter ref="${filterRef}"/>` : "";

  const merges = Array.isArray(sheet.merges) ? sheet.merges : [];
  const mergesXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges
        .map((ref) => `<mergeCell ref="${ref}"/>`)
        .join("")}</mergeCells>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${dimension}"/>${paneXml}<sheetFormatPr defaultRowHeight="15"/>${columnsXml}<sheetData>${rowXml.join("")}</sheetData>${filterXml}${mergesXml}</worksheet>`;
}

// Estilos:
// 0: normal
// 1: encabezado oscuro (compatibilidad)
// 2: título (compatibilidad)
// 3: encabezado de tabla (negrita, centrado, ajuste)
// 4: título de semana (negrita)
// 5: celda genérica de turno (compatibilidad)
// 6: ausencia semanal (amarillo, centrado, negrita)
// 7: descanso (gris claro)
// 8: Mañana 1
// 9: Mañana 2
// 10: Mañana 3
// 11: Jornada completa con domingo
// 12: Turno sin sábado
// 13: Tarde
// 14: Tarde 1
// 15: Noche
// 16: ausencia puntual en día
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF1F2937"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="14"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE6C8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFBFDBFE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF93C5FD"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDE68A"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA7F3D0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFED7AA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCA5A5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC4B5FD"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="17"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="7" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="8" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="9" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="10" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="11" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="12" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="13" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`;

export function buildWorkbook({ sheets = [], stylesXml } = {}) {
  if (!Array.isArray(sheets) || !sheets.length)
    throw new Error("El libro debe tener al menos una hoja.");
  const usedNames = new Set();
  const normalizedSheets = sheets.map((sheet, index) => ({
    ...sheet,
    name: safeSheetName(sheet.name, index, usedNames),
  }));

  const files = [];
  files.push({
    name: "[Content_Types].xml",
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${normalizedSheets
      .map(
        (_, index) =>
          `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("")}</Types>`,
  });
  files.push({
    name: "_rels/.rels",
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  });
  files.push({
    name: "xl/workbook.xml",
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${normalizedSheets
      .map(
        (sheet, index) =>
          `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
      )
      .join("")}</sheets></workbook>`,
  });
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${normalizedSheets
      .map(
        (_, index) =>
          `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
      )
      .join("")}<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  });
  files.push({ name: "xl/styles.xml", data: stylesXml || STYLES_XML });
  normalizedSheets.forEach((sheet, index) => {
    files.push({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: sheetXml(sheet),
    });
  });

  return buildZip(files);
}
