// Patrones basados en la planificación semanal de noviembre; se conservan los ID del Excel.
export const SHIFT_TEMPLATES = [
  {
    id: "manana-1",
    name: "Mañana 1",
    group: "Mañana",
    description: "Entrada 06:00; sale 3:00 pm el lunes y 2:30 pm de martes a viernes.",
    sourceIds: { 1: 197, 2: 620, 3: 620, 4: 620, 5: 620, 6: 565 },
    days: {
      1: [
        ["06:00", "12:00"],
        ["13:00", "15:00"],
      ],
      2: [
        ["06:00", "12:00"],
        ["13:00", "14:30"],
      ],
      3: [
        ["06:00", "12:00"],
        ["13:00", "14:30"],
      ],
      4: [
        ["06:00", "12:00"],
        ["13:00", "14:30"],
      ],
      5: [
        ["06:00", "12:00"],
        ["13:00", "14:30"],
      ],
      6: [["06:00", "10:00"]],
    },
  },
  {
    id: "manana-2",
    name: "Mañana 2",
    group: "Mañana",
    description: "Entrada 07:30 de lunes a viernes; sábado 07:30 a 11:30.",
    sourceIds: { 1: 2, 2: 33, 3: 33, 4: 33, 5: 33, 6: 225 },
    days: {
      1: [
        ["07:30", "13:00"],
        ["14:00", "16:30"],
      ],
      2: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      3: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      4: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      5: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      6: [["07:30", "11:30"]],
    },
  },
  {
    id: "manana-3",
    name: "Mañana 3",
    group: "Mañana",
    description: "Lunes a viernes como Mañana 2; sábado 09:00 a 13:00.",
    sourceIds: { 1: 2, 2: 33, 3: 33, 4: 33, 5: 33, 6: 16 },
    days: {
      1: [
        ["07:30", "13:00"],
        ["14:00", "16:30"],
      ],
      2: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      3: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      4: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      5: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      6: [["09:00", "13:00"]],
    },
  },
  {
    id: "domingo-especial",
    name: "Jornada completa con domingo",
    group: "Mañana / Domingo",
    description: "Incluye sábado 13:00–17:00 y domingo con dos intervalos.",
    sourceIds: { 1: 2, 2: 33, 3: 33, 4: 33, 5: 33, 6: 528, 0: -1 },
    days: {
      1: [
        ["07:30", "13:00"],
        ["14:00", "16:30"],
      ],
      2: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      3: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      4: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      5: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      6: [["13:00", "17:00"]],
      0: [
        ["07:00", "13:00"],
        ["14:00", "22:00"],
      ],
    },
  },
  {
    id: "lunes-festivo",
    name: "Lunes Festivo",
    group: "Mañana / Domingo",
    description: "Misma jornada que domingo cuando el lunes es feriado.",
    sourceIds: { 1: 2, 2: 33, 3: 33, 4: 33, 5: 33, 6: 528, 0: -1 },
    days: {
      1: [
        ["07:00", "13:00"],
        ["14:00", "22:00"],
      ],
      2: [
        ["07:30", "13:00"],
        ["14:00", "16:30"],
      ],
      3: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      4: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      5: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      6: [["13:00", "17:00"]],
      0: [
        ["07:00", "13:00"],
        ["14:00", "22:00"],
      ],
    },
  },
  {
    id: "sin-sabado",
    name: "Turno sin sábado",
    group: "Mañana",
    description: "Lunes a viernes de 07:30 a 16:30/16:00; sin jornada sabatina.",
    sourceIds: { 1: 2, 2: 33, 3: 33, 4: 33, 5: 33 },
    days: {
      1: [
        ["07:30", "13:00"],
        ["14:00", "16:30"],
      ],
      2: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      3: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      4: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
      5: [
        ["07:30", "13:00"],
        ["14:00", "16:00"],
      ],
    },
  },
  {
    id: "tarde",
    name: "Tarde",
    group: "Tarde",
    description: "Pausa de 18:00 a 19:00; sábado 17:00 a 21:00.",
    sourceIds: { 1: 468, 2: 573, 3: 573, 4: 573, 5: 573, 6: 1039 },
    days: {
      1: [
        ["13:00", "18:00"],
        ["19:00", "22:00"],
      ],
      2: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      3: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      4: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      5: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      6: [["17:00", "21:00"]],
    },
  },
  {
    id: "tarde-1",
    name: "Tarde 1",
    group: "Tarde",
    description: "Mismo horario de tarde entre semana; sábado 09:00 a 13:00.",
    sourceIds: { 1: 468, 2: 573, 3: 573, 4: 573, 5: 573, 6: 16 },
    days: {
      1: [
        ["13:00", "18:00"],
        ["19:00", "22:00"],
      ],
      2: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      3: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      4: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      5: [
        ["13:00", "18:00"],
        ["19:00", "21:30"],
      ],
      6: [["09:00", "13:00"]],
    },
  },
  {
    id: "noche",
    name: "Noche",
    group: "Noche",
    description:
      "Ciclo nocturno: sábado 21:00 a domingo 06:00 y noches siguientes hasta el sábado 06:00.",
    sourceIds: { 0: 1539, 1: 1539, 2: 1539, 3: 1539, 4: 1539, 5: 1539, 6: 1539 },
    days: {
      6: [["21:00", "06:00+1"]],
      0: [["21:00", "06:00+1"]],
      1: [["21:00", "06:00+1"]],
      2: [["21:00", "06:00+1"]],
      3: [["21:00", "06:00+1"]],
      4: [["21:00", "06:00+1"]],
      5: [["21:00", "06:00+1"]],
    },
  },
];

export function migrateMorningEntryTimes(templates) {
  let changed = false;
  const migratedTemplates = templates.map((template) => {
    if (
      ![
        "manana-2",
        "manana-3",
        "sin-sabado",
        "domingo-especial",
        "lunes-festivo",
      ].includes(template.id) ||
      !template.days
    )
      return template;

    let templateChanged = false;
    const days = Object.fromEntries(
      Object.entries(template.days).map(([day, intervals]) => {
        const hasStandardAfternoonEnd = intervals
          .slice(1)
          .some(([, end]) => ["16:00", "16:30"].includes(end));
        const isSaturdayMorningTwo =
          template.id === "manana-2" &&
          Number(day) === 6 &&
          intervals.length === 1 &&
          intervals[0][1] === "11:30";
        if (
          !(Number(day) >= 1 && Number(day) <= 5 && hasStandardAfternoonEnd) &&
          !isSaturdayMorningTwo
        )
          return [day, intervals];
        return [
          day,
          intervals.map((interval) => {
            const isLegacyStart =
              interval[0] === "07:00" &&
              (interval[1] === "13:00" ||
                (isSaturdayMorningTwo && interval[1] === "11:30"));
            if (!isLegacyStart)
              return interval;
            templateChanged = true;
            return ["07:30", ...interval.slice(1)];
          }),
        ];
      }),
    );
    if (!templateChanged) return template;
    changed = true;
    return { ...template, days };
  });
  return { templates: migratedTemplates, changed };
}

export function intervalsFor(template, date) {
  const dateAtNoon = new Date(`${date}T12:00:00`);
  const dayOfWeek = dateAtNoon.getDay();
  return (template.days?.[dayOfWeek] || []).map(([start, end]) => ({
    start,
    end,
    overnight: end.includes("+1"),
  }));
}