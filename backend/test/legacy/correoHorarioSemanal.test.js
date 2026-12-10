import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  deliverWeeklySchedules,
  getUpcomingWeekRange,
  isWeeklyScheduleEmailDue,
  startWeeklyScheduleEmailWorker,
} from "../../src/legacy/correoHorarioSemanal.js";
import { buildPublishedWeeklyDirectoryWorkbook } from "../../src/legacy/directorioSemanal.js";

test("prepara la semana siguiente al sábado local", () => {
  const range = getUpcomingWeekRange(
    new Date("2026-11-14T18:00:00.000Z"),
    "America/Bogota",
  );
  assert.deepEqual(range, { from: "2026-11-16", to: "2026-11-22" });
});

test("permite elegir otro día de envío y calcula la semana correspondiente", () => {
  // Viernes 13/11 al mediodía en Bogotá -> se prepara la semana del 16 al 22.
  assert.deepEqual(
    getUpcomingWeekRange(
      new Date("2026-11-13T17:00:00.000Z"),
      "America/Bogota",
      5,
    ),
    { from: "2026-11-16", to: "2026-11-22" },
  );
  // Lunes 16/11 al mediodía -> se distribuye la semana que empieza ese día.
  assert.deepEqual(
    getUpcomingWeekRange(
      new Date("2026-11-16T17:00:00.000Z"),
      "America/Bogota",
      1,
    ),
    { from: "2026-11-16", to: "2026-11-22" },
  );
  assert.equal(
    isWeeklyScheduleEmailDue(
      new Date("2026-11-13T17:00:00.000Z"),
      "12:00",
      "America/Bogota",
      5,
    ),
    true,
  );
  assert.equal(
    isWeeklyScheduleEmailDue(
      new Date("2026-11-14T17:00:00.000Z"),
      "12:00",
      "America/Bogota",
      5,
    ),
    false,
  );
});

test("el envío automático respeta el día configurado", async () => {
  const db = {
    settings: {
      weeklyScheduleEmailEnabled: true,
      weeklyScheduleSendTime: "12:00",
      weeklyScheduleTimezone: "America/Bogota",
      weeklyScheduleSendDay: 5,
    },
    employees: [
      { id: "e1", name: "Ana", active: true, email: "ana@example.com" },
    ],
    assignments: [],
    availabilityEvents: [],
  };
  const sendMail = async () => {};
  const saturday = await deliverWeeklySchedules({
    db,
    saveDb: async () => {},
    sendMail,
    now: new Date("2026-11-14T17:00:00.000Z"),
  });
  assert.equal(saturday.reason, "not-due");
  const friday = await deliverWeeklySchedules({
    db,
    saveDb: async () => {},
    sendMail,
    now: new Date("2026-11-13T17:00:00.000Z"),
  });
  assert.equal(friday.sent, 1);
});

test("respeta el sábado y la hora configurada en la zona horaria", () => {
  assert.equal(
    isWeeklyScheduleEmailDue(
      new Date("2026-11-14T16:59:00.000Z"),
      "12:00",
      "America/Bogota",
    ),
    false,
  );
  assert.equal(
    isWeeklyScheduleEmailDue(
      new Date("2026-11-14T17:00:00.000Z"),
      "12:00",
      "America/Bogota",
    ),
    true,
  );
  assert.equal(
    isWeeklyScheduleEmailDue(
      new Date("2026-11-15T17:00:00.000Z"),
      "12:00",
      "America/Bogota",
    ),
    false,
  );
});

test("ignora horas inválidas", () => {
  assert.equal(
    isWeeklyScheduleEmailDue(new Date("2026-11-14T18:00:00.000Z"), "25:00"),
    false,
  );
});

test("envía el reporte completo con turnos publicados y no repite entregas", async () => {
  const db = {
    settings: {
      weeklyScheduleEmailEnabled: true,
      weeklyScheduleSendTime: "12:00",
      weeklyScheduleTimezone: "America/Bogota",
    },
    employees: [
      { id: "employee-1", name: "Ana Pérez", active: true, email: "ana@example.com" },
      { id: "employee-2", name: "Luis", active: true, email: "" },
    ],
    assignments: [
      { id: "published", employeeId: "employee-1", date: "2026-11-16", status: "PUBLICADO", templateName: "Mañana", intervals: [] },
      { id: "draft", employeeId: "employee-1", date: "2026-11-17", status: "BORRADOR", templateName: "Tarde", intervals: [] },
    ],
    availabilityEvents: [],
  };
  const sentMessages = [];
  let saveCount = 0;
  const options = {
    db,
    saveDb: async () => { saveCount++; },
    sendMail: async (message) => { sentMessages.push(message); },
    now: new Date("2026-11-14T17:00:00.000Z"),
  };

  const firstResult = await deliverWeeklySchedules(options);
  const secondResult = await deliverWeeklySchedules(options);

  assert.equal(firstResult.sent, 1);
  assert.equal(secondResult.sent, 0);
  assert.equal(secondResult.skipped, 1);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].to, "ana@example.com");
  assert.equal(
    sentMessages[0].attachments[0].filename,
    "Directorio semanal del 16 al 22 de noviembre del 2026.xlsx",
  );
  assert.ok(sentMessages[0].attachments[0].content.length > 0);
  assert.equal(saveCount, 1);
});

test("envío manual manda a todos el mismo reporte semanal con los campos configurados", async () => {
  const db = {
    settings: { weeklyScheduleEmailEnabled: false, directoryCompany: "Empresa de prueba" },
    employees: [
      { id: "active", name: "Ana", active: true, email: "ana@example.com" },
      { id: "inactive", name: "Luis", active: false, email: "luis@example.com" },
      { id: "no-email", name: "Eva", active: true, email: "" },
      { id: "second-active", name: "María López", active: true, email: "maria@example.com" },
    ],
    assignments: [
      {
        employeeId: "active",
        date: "2026-11-09",
        status: "PUBLICADO",
        intervals: [{ start: "09:00", end: "17:00", overnight: false }],
      },
      {
        employeeId: "active",
        date: "2026-11-10",
        status: "BORRADOR",
        intervals: [{ start: "10:00", end: "18:00", overnight: false }],
      },
    ],
    availabilityEvents: [],
  };
  const messages = [];
  const range = { from: "2026-11-09", to: "2026-11-15" };
  const exportedReport = await buildPublishedWeeklyDirectoryWorkbook({
    ...db,
    from: range.from,
    to: range.to,
  });
  const result = await deliverWeeklySchedules({
    db,
    saveDb: async () => {},
    sendMail: async (message) => { messages.push(message); },
    rangeOverride: range,
    batchId: "manual-test",
    now: new Date("2026-11-11T12:00:00.000Z"),
  });

  assert.deepEqual(result.week, range);
  assert.equal(result.recipients, 2);
  assert.equal(result.sent, 2);
  assert.equal(result.noEmail, 1);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((message) => message.to).sort(), [
    "ana@example.com",
    "maria@example.com",
  ]);
  assert.strictEqual(
    messages[0].attachments[0].content,
    messages[1].attachments[0].content,
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(messages[0].attachments[0].content);
  const worksheet = workbook.getWorksheet("HORARIOS");
  assert.equal(worksheet.getImages().length, 8);
  assert.match(worksheet.getCell("G4").value, /Lunes 9:00 am a 5:00 pm/);
  assert.doesNotMatch(worksheet.getCell("G4").value, /Martes/);
  assert.equal(worksheet.getCell("A5").value, "Eva");
  assert.equal(worksheet.getCell("F5").value, "Sin correo registrado");
  assert.equal(worksheet.getCell("G5").value, "Sin turnos publicados");
  assert.equal(worksheet.getCell("A6").value, "María");
  assert.equal(worksheet.getCell("A7").value, null);

  const exportedWorkbook = new ExcelJS.Workbook();
  await exportedWorkbook.xlsx.load(exportedReport.buffer);
  const exportedSheet = exportedWorkbook.getWorksheet("HORARIOS");
  const values = (sheet) =>
    Array.from({ length: sheet.rowCount }, (_, rowIndex) =>
      Array.from({ length: sheet.columnCount }, (_, columnIndex) =>
        sheet.getRow(rowIndex + 1).getCell(columnIndex + 1).value,
      ),
    );
  assert.deepEqual(values(worksheet), values(exportedSheet));
  assert.equal(exportedSheet.getImages().length, 8);
});

test("el envío manual limita destinatarios a los colaboradores seleccionados", async () => {
  const db = {
    settings: { directoryCompany: "Empresa de prueba" },
    employees: [
      { id: "uno", name: "Colaborador Uno", active: true, email: "uno@example.com" },
      { id: "dos", name: "Colaborador Dos", active: true, email: "dos@example.com" },
      { id: "tres", name: "Colaborador Tres", active: true, email: "tres@example.com" },
    ],
    assignments: [],
    availabilityEvents: [],
  };
  const messages = [];
  const result = await deliverWeeklySchedules({
    db,
    saveDb: async () => {},
    sendMail: async (message) => { messages.push(message); },
    rangeOverride: { from: "2026-11-09", to: "2026-11-15" },
    batchId: "selected-recipients",
    employeeIds: ["dos"],
    now: new Date("2026-11-11T12:00:00.000Z"),
  });

  assert.equal(result.recipients, 1);
  assert.equal(result.sent, 1);
  assert.equal(result.noEmail, 0);
  assert.deepEqual(messages.map((message) => message.to), ["dos@example.com"]);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(messages[0].attachments[0].content);
  const worksheet = workbook.getWorksheet("HORARIOS");
  assert.deepEqual(
    [worksheet.getCell("A4").value, worksheet.getCell("A5").value, worksheet.getCell("A6").value],
    ["Colaborador", "Colaborador", "Colaborador"],
  );
  assert.deepEqual(
    [worksheet.getCell("B4").value, worksheet.getCell("B5").value, worksheet.getCell("B6").value],
    ["Uno", "Dos", "Tres"],
  );
});

test("respeta reservas activas de otra instancia", async () => {
  const result = await deliverWeeklySchedules({
    db: {
      settings: { weeklyScheduleEmailEnabled: true, weeklyScheduleSendTime: "12:00" },
      employees: [{ id: "employee-1", name: "Ana", active: true, email: "ana@example.com" }],
      assignments: [],
      availabilityEvents: [],
    },
    saveDb: async () => {},
    claimDelivery: async () => false,
    sendMail: async () => assert.fail("No debe enviar sin reclamar la reserva."),
    now: new Date("2026-11-14T17:00:00.000Z"),
  });

  assert.equal(result.sent, 0);
  assert.equal(result.skipped, 1);
});

test("el programador reutiliza las reservas persistentes de entregas", async () => {
  let claimed = 0;
  let finished = 0;
  let released = 0;
  let workerResult = null;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });
  const stop = startWeeklyScheduleEmailWorker({
    getDb: () => ({
      settings: {
        weeklyScheduleEmailEnabled: true,
        weeklyScheduleSendTime: "12:00",
        weeklyScheduleTimezone: "America/Bogota",
      },
      employees: [
        { id: "employee-1", name: "Ana", active: true, email: "ana@example.com" },
      ],
      assignments: [],
      availabilityEvents: [],
    }),
    saveDb: async () => {},
    sendMail: async () => {},
    claimDelivery: async () => {
      claimed++;
      return true;
    },
    finishDelivery: async () => {
      finished++;
    },
    releaseDelivery: async () => {
      released++;
    },
    now: () => new Date("2026-11-14T17:00:00.000Z"),
    onResult: (result) => {
      workerResult = result;
      resolveDone();
    },
  });
  await done;
  stop();
  assert.equal(workerResult.sent, 1);
  assert.equal(claimed, 1);
  assert.equal(finished, 1);
  assert.equal(released, 0);
});

test("libera la reserva cuando falla el envío", async () => {
  let released = false;
  const result = await deliverWeeklySchedules({
    db: {
      settings: { weeklyScheduleEmailEnabled: true, weeklyScheduleSendTime: "12:00" },
      employees: [{ id: "employee-1", name: "Ana", active: true, email: "ana@example.com" }],
      assignments: [],
      availabilityEvents: [],
    },
    saveDb: async () => {},
    claimDelivery: async () => true,
    releaseDelivery: async () => { released = true; },
    sendMail: async () => { throw new Error("SMTP no disponible"); },
    now: new Date("2026-11-14T17:00:00.000Z"),
  });

  assert.equal(result.failed, 1);
  assert.equal(released, true);
});