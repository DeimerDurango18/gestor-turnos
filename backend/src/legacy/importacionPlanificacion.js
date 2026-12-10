import ExcelJS from "exceljs";
import { normalizeGeoVictoriaId as normalizarIdentificadorGeoVictoria } from "./integracionGeoVictoria.js";
import {
  addDaysISO as agregarDiasISO,
  buildIntervals as construirIntervalos,
  calculateWorkMinutes as calcularMinutosLaborales,
  getDayOfWeek as obtenerDiaDeLaSemana,
  getWeekStart as obtenerInicioDeSemana,
  isValidISODate as esFechaISOValida,
} from "./horario.js";

const NOMBRES_MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

function obtenerValorCelda(celda) {
  const valor = celda?.value;
  if (valor && typeof valor === "object" && "result" in valor)
    return valor.result ?? "";
  return valor ?? "";
}

function normalizarTexto(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase();
}

function completarDia(dia) {
  return String(dia).padStart(2, "0");
}

function obtenerClaveMes(nombre, anio) {
  const nombreNormalizado = normalizarTexto(nombre);
  const indiceMes = NOMBRES_MESES.findIndex(
    (mes) => normalizarTexto(mes) === nombreNormalizado,
  );
  if (indiceMes < 0 || !/^\d{4}$/.test(String(anio))) return null;
  return `${anio}-${String(indiceMes + 1).padStart(2, "0")}`;
}

function detectarMesYAnio(nombreHoja, titulo) {
  const patrones = [
    /^matriz\s+([^\s]+)\s+(\d{4})$/i,
    /matriz\s+de\s+turnos\s*-+\s*([^\s]+)\s+(\d{4})/i,
  ];
  for (const patron of patrones) {
    const coincidencia = String(nombreHoja || "").match(patron);
    if (coincidencia) return obtenerClaveMes(coincidencia[1], coincidencia[2]);
  }
  const coincidenciaTitulo = String(titulo || "").match(
    /matriz\s+de\s+turnos\s*-+\s*([^\s]+)\s+(\d{4})/i,
  );
  return coincidenciaTitulo
    ? obtenerClaveMes(coincidenciaTitulo[1], coincidenciaTitulo[2])
    : null;
}

function obtenerIdOrigenPorFecha(plantilla, fecha) {
  const dia = obtenerDiaDeLaSemana(fecha);
  const identificadoresOrigen = plantilla?.sourceIds || {};
  if (identificadoresOrigen[dia] !== undefined) return identificadoresOrigen[dia];
  if (identificadoresOrigen[String(dia)] !== undefined)
    return identificadoresOrigen[String(dia)];
  return undefined;
}

function coincidenIdentificadoresOrigen(izquierdo, derecho) {
  return String(izquierdo ?? "") === String(derecho ?? "");
}

function agregarIncidencia(incidencias, gravedad, codigo, mensaje, contexto = {}) {
  incidencias.push({ severity: gravedad, code: codigo, message: mensaje, ...contexto });
}

export async function analizarLibroMatrizMensual(
  contenidoArchivo,
  { employees: empleados = [], templates: plantillas = [], fileName: nombreArchivo = "" } = {},
) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(contenidoArchivo);

  const empleadoPorDocumento = new Map();
  for (const empleado of empleados) {
    const documento = normalizarIdentificadorGeoVictoria(empleado?.document);
    if (documento && !empleadoPorDocumento.has(documento))
      empleadoPorDocumento.set(documento, empleado);
  }

  const registros = [];
  const incidencias = [];
  let hojasRevisadas = 0;

  for (const hoja of libro.worksheets) {
    const filas = [];
    hoja.eachRow((fila, numeroFila) => filas.push({ fila, numeroFila }));
    if (!filas.length) continue;

    const indiceEncabezado = filas.findIndex(({ fila }) => {
      const primerValor = String(obtenerValorCelda(fila.getCell(1)) ?? "").trim().toLowerCase();
      if (primerValor !== "cc") return false;
      return fila.cellCount >= 2;
    });
    if (indiceEncabezado < 0) {
      agregarIncidencia(incidencias, "warning", "HOJA_IGNORADA", "La hoja no tiene una matriz reconocible.", {
        sheet: hoja.name,
      });
      continue;
    }

    const titulo = obtenerValorCelda(filas[0].fila.getCell(1));
    const prefijoMes = detectarMesYAnio(hoja.name, titulo);
    if (!prefijoMes) {
      agregarIncidencia(incidencias, "error", "MES_NO_DETECTADO", "No se pudo detectar el mes del archivo.", {
        sheet: hoja.name,
      });
      continue;
    }
    hojasRevisadas += 1;

    const encabezado = filas[indiceEncabezado].fila;
    const columnasDia = [];
    let columnaNombre = null;
    for (let columna = 1; columna <= encabezado.cellCount; columna += 1) {
      const celda = encabezado.getCell(columna);
      if (columna > 1) {
        const dia = Number(obtenerValorCelda(celda));
        if (Number.isInteger(dia) && dia >= 1 && dia <= 31) {
          columnasDia.push({ column: columna, day: dia });
          continue;
        }
      }
      const etiqueta = normalizarTexto(obtenerValorCelda(celda));
      if (["nombre", "colaborador", "nombre colaborador"].includes(etiqueta))
        columnaNombre = columna;
    }
    if (!columnasDia.length) {
      agregarIncidencia(incidencias, "warning", "HOJA_IGNORADA", "La hoja no tiene columnas de día 1 a 31.", {
        sheet: hoja.name,
      });
      continue;
    }

    const inactivosAdvertidos = new Set();
    for (const { fila, numeroFila } of filas.slice(indiceEncabezado + 1)) {
      const documento = normalizarIdentificadorGeoVictoria(obtenerValorCelda(fila.getCell(1)));
      if (!documento) continue;
      const empleado = empleadoPorDocumento.get(documento);
      if (!empleado) {
        agregarIncidencia(
          incidencias,
          "error",
          "EMPLEADO_DESCONOCIDO",
          `No existe un colaborador con documento ${documento}.`,
          { sheet: hoja.name, row: numeroFila, document: documento },
        );
        continue;
      }
      if (columnaNombre) {
        const nombreDeclarado = String(obtenerValorCelda(fila.getCell(columnaNombre)) ?? "").trim();
        if (
          nombreDeclarado &&
          normalizarTexto(nombreDeclarado) !== normalizarTexto(empleado.name)
        ) {
          agregarIncidencia(
            incidencias,
            "warning",
            "NOMBRE_NO_COINCIDE",
            `El nombre ${nombreDeclarado} no coincide con ${empleado.name}; se usó el documento.`,
            { sheet: hoja.name, row: numeroFila, document: documento },
          );
        }
      }
      if (empleado.active === false && !inactivosAdvertidos.has(empleado.id)) {
        inactivosAdvertidos.add(empleado.id);
        agregarIncidencia(
          incidencias,
          "warning",
          "EMPLEADO_INACTIVO",
          `${empleado.name} está inactivo; sus turnos se importarán igualmente.`,
          { sheet: hoja.name, document: documento },
        );
      }

      const valoresPorSemana = new Map();
      for (const { column: columna, day: dia } of columnasDia) {
        const valorOrigen = obtenerValorCelda(fila.getCell(columna));
        if (valorOrigen === "" || valorOrigen === null || valorOrigen === undefined) continue;
        const fechaOrigen = `${prefijoMes}-${completarDia(dia)}`;
        const inicioSemana = obtenerInicioDeSemana(fechaOrigen);
        if (!valoresPorSemana.has(inicioSemana)) valoresPorSemana.set(inicioSemana, new Map());
        valoresPorSemana.get(inicioSemana).set(fechaOrigen, valorOrigen);
      }

      const ambiguedadesAdvertidas = new Set();
      for (const { column: columna, day: dia } of columnasDia) {
        const valorOrigen = obtenerValorCelda(fila.getCell(columna));
        if (valorOrigen === "" || valorOrigen === null || valorOrigen === undefined) continue;
        const fechaOrigen = `${prefijoMes}-${completarDia(dia)}`;
        if (!esFechaISOValida(fechaOrigen)) {
          agregarIncidencia(incidencias, "error", "FECHA_INVALIDA", `La fecha ${fechaOrigen} no es válida.`, {
            sheet: hoja.name,
            row: numeroFila,
            column: columna,
          });
          continue;
        }

        const datosComunes = {
          sheet: hoja.name,
          row: numeroFila,
          column: columna,
          sourceDate: fechaOrigen,
          dayOfMonth: dia,
          document: documento,
          employeeId: empleado.id,
          employeeName: empleado.name,
          sourceValue: valorOrigen,
        };
        if (Number(valorOrigen) === -1) {
          registros.push({ ...datosComunes, type: "rest" });
          continue;
        }

        let candidatas = plantillas.filter((plantilla) =>
          coincidenIdentificadoresOrigen(obtenerIdOrigenPorFecha(plantilla, fechaOrigen), valorOrigen),
        );
        if (candidatas.length > 1) {
          const valores = valoresPorSemana.get(obtenerInicioDeSemana(fechaOrigen)) || new Map();
          const puntuaciones = candidatas
            .map((plantilla) => ({
              plantilla,
              puntuacion: [...valores.entries()].filter(([fecha, valor]) =>
                coincidenIdentificadoresOrigen(obtenerIdOrigenPorFecha(plantilla, fecha), valor),
              ).length,
            }))
            .sort((a, b) => b.puntuacion - a.puntuacion);
          candidatas = puntuaciones.map((elemento) => elemento.plantilla);
          if (puntuaciones[0].puntuacion === puntuaciones[1].puntuacion) {
            const clave = `${fechaOrigen}|${valorOrigen}`;
            if (!ambiguedadesAdvertidas.has(clave)) {
              ambiguedadesAdvertidas.add(clave);
              agregarIncidencia(
                incidencias,
                "warning",
                "TURNO_AMBIGUO",
                `El ID ${valorOrigen} del ${fechaOrigen} es ambiguo; se usó ${
                  candidatas[0].name || candidatas[0].id
                }.`,
                { sheet: hoja.name, row: numeroFila, column: columna },
              );
            }
          }
        }
        if (!candidatas.length) {
          agregarIncidencia(
            incidencias,
            "error",
            "TURNO_DESCONOCIDO",
            `El ID ${valorOrigen} del ${fechaOrigen} no corresponde a ninguna jornada configurada.`,
            { sheet: hoja.name, row: numeroFila, column: columna, document: documento },
          );
          continue;
        }
        const plantilla = candidatas[0];
        registros.push({
          ...datosComunes,
          type: "assignment",
          templateId: plantilla.id,
          templateName: plantilla.name,
          group: plantilla.group,
        });
      }
    }
  }

  registros.sort((a, b) => a.sourceDate.localeCompare(b.sourceDate) || a.row - b.row);
  const fechas = registros.map((registro) => registro.sourceDate).sort();
  const errores = incidencias.filter((incidencia) => incidencia.severity === "error").length;
  const advertencias = incidencias.filter((incidencia) => incidencia.severity === "warning").length;
  return {
    format: "monthly-matrix",
    fileName: nombreArchivo,
    sourceRange: fechas.length ? { from: fechas[0], to: fechas[fechas.length - 1] } : null,
    records: registros,
    issues: incidencias,
    summary: {
      sheets: hojasRevisadas,
      assignments: registros.filter((registro) => registro.type === "assignment").length,
      rests: registros.filter((registro) => registro.type === "rest").length,
      employees: new Set(registros.map((registro) => registro.employeeId)).size,
      errors: errores,
      warnings: advertencias,
    },
  };
}

export function adaptarImportacionPlanificacion(
  matrizAnalizada,
  {
    startDate: fechaInicio,
    endDate: fechaFin,
    templates: plantillas = [],
    existing: asignacionesExistentes = [],
  } = {},
) {
  const incidencias = [...(matrizAnalizada?.issues || [])];
  if (!esFechaISOValida(fechaInicio) || !esFechaISOValida(fechaFin) || fechaFin < fechaInicio) {
    agregarIncidencia(incidencias, "error", "RANGO_INVALIDO", "El rango de destino no es válido.");
    return {
      assignments: [],
      blockedKeys: [],
      issues: incidencias,
      summary: { imported: 0, rests: 0, collisions: 0, omitted: 0 },
    };
  }

  const fechasDestino = [];
  for (let fecha = fechaInicio; fecha <= fechaFin; fecha = agregarDiasISO(fecha, 1))
    fechasDestino.push(fecha);

  const registrosPorDia = new Map();
  for (const registro of matrizAnalizada?.records || []) {
    if (!registrosPorDia.has(registro.dayOfMonth)) registrosPorDia.set(registro.dayOfMonth, []);
    registrosPorDia.get(registro.dayOfMonth).push(registro);
  }

  const plantillaPorId = new Map(plantillas.map((plantilla) => [plantilla.id, plantilla]));
  const clavesExistentes = new Set(
    (asignacionesExistentes || [])
      .filter((asignacion) => asignacion && asignacion.status !== "CANCELADO")
      .map((asignacion) => `${asignacion.employeeId}|${asignacion.date}`),
  );
  const clavesUtilizadas = new Set();
  const diasRevisados = new Set();
  const asignaciones = [];
  const clavesBloqueadas = [];
  let colisiones = 0;
  let diasOmitidos = 0;

  for (const fecha of fechasDestino) {
    const dia = Number(fecha.slice(8, 10));
    diasRevisados.add(dia);
    for (const registro of registrosPorDia.get(dia) || []) {
      const clave = `${registro.employeeId}|${fecha}`;
      if (clavesExistentes.has(clave) || clavesUtilizadas.has(clave)) {
        colisiones += 1;
        agregarIncidencia(
          incidencias,
          "warning",
          "PATRON_OMITIDO",
          `Se omitió ${registro.employeeName} del ${fecha} porque ya tiene un turno.`,
          { date: fecha, document: registro.document },
        );
        continue;
      }
      clavesUtilizadas.add(clave);

      if (registro.type === "rest") {
        clavesBloqueadas.push(clave);
        continue;
      }

      const plantilla = plantillaPorId.get(registro.templateId);
      if (!plantilla) {
        agregarIncidencia(
          incidencias,
          "error",
          "TURNO_DESCONOCIDO",
          `La jornada ${registro.templateId} no existe en el catálogo actual.`,
          { date: fecha, document: registro.document },
        );
        continue;
      }
      const intervalos = construirIntervalos(plantilla, fecha);
      if (!intervalos.length) {
        agregarIncidencia(
          incidencias,
          "warning",
          "JORNADA_SIN_HORARIO",
          `${plantilla.name || plantilla.id} no tiene horario el ${fecha}.`,
          { date: fecha, document: registro.document },
        );
        continue;
      }
      asignaciones.push({
        employeeId: registro.employeeId,
        employeeName: registro.employeeName,
        templateId: plantilla.id,
        templateName: plantilla.name,
        group: plantilla.group,
        date: fecha,
        intervals: intervalos,
        workMinutes: calcularMinutosLaborales(intervalos),
        status: "BORRADOR",
        source: "IMPORTADA",
        protected: false,
        notes: `Patrón importado de ${registro.sourceDate}`,
        importSourceDate: registro.sourceDate,
      });
    }
  }

  for (const dia of registrosPorDia.keys()) {
    if (!diasRevisados.has(dia)) {
      diasOmitidos += 1;
      agregarIncidencia(
        incidencias,
        "warning",
        "DIA_OMITIDO",
        `El día ${dia} del patrón no existe en el rango destino.`,
        { day: dia },
      );
    }
  }

  const resumen = {
    imported: asignaciones.length,
    rests: clavesBloqueadas.length,
    collisions: colisiones,
    omitted: diasOmitidos,
    errors: incidencias.filter((incidencia) => incidencia.severity === "error").length,
    warnings: incidencias.filter((incidencia) => incidencia.severity === "warning").length,
  };
  return { assignments: asignaciones, blockedKeys: clavesBloqueadas, issues: incidencias, summary: resumen };
}

export async function analizarVistaPreviaImportacionPlanificacion({
  workbookBase64: archivoBase64,
  employees: empleados = [],
  templates: plantillas = [],
  fileName: nombreArchivo = "",
} = {}) {
  if (typeof archivoBase64 !== "string" || !archivoBase64)
    throw new Error("No se recibió el archivo de matriz.");
  if (archivoBase64.length > 30 * 1024 * 1024)
    throw new Error("El archivo es demasiado grande.");

  const contenidoArchivo = Buffer.from(archivoBase64, "base64");
  return analizarLibroMatrizMensual(contenidoArchivo, {
    employees: empleados,
    templates: plantillas,
    fileName: nombreArchivo,
  });
}

export async function prepararImportacionPlanificacion({
  workbookBase64: archivoBase64,
  employees: empleados = [],
  templates: plantillas = [],
  startDate: fechaInicio,
  endDate: fechaFin,
  existing: asignacionesExistentes = [],
  fileName: nombreArchivo = "",
} = {}) {
  if (typeof archivoBase64 !== "string" || !archivoBase64)
    throw new Error("No se recibió el archivo de matriz.");
  if (archivoBase64.length > 30 * 1024 * 1024)
    throw new Error("El archivo es demasiado grande.");

  const contenidoArchivo = Buffer.from(archivoBase64, "base64");
  const matrizAnalizada = await analizarLibroMatrizMensual(contenidoArchivo, {
    employees: empleados,
    templates: plantillas,
    fileName: nombreArchivo,
  });
  const importacionAdaptada = adaptarImportacionPlanificacion(matrizAnalizada, {
    startDate: fechaInicio,
    endDate: fechaFin,
    templates: plantillas,
    existing: asignacionesExistentes,
  });
  return {
    format: matrizAnalizada.format,
    fileName: matrizAnalizada.fileName,
    sourceRange: matrizAnalizada.sourceRange,
    records: matrizAnalizada.records,
    issues: importacionAdaptada.issues,
    summary: importacionAdaptada.summary,
    assignments: importacionAdaptada.assignments,
    blockedKeys: importacionAdaptada.blockedKeys,
  };
}
