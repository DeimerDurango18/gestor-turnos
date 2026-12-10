import test from "node:test";
import assert from "node:assert/strict";
import { createInitialDb } from "../../src/legacy/baseDatos.js";

const initialAdminVariables = [
  "INITIAL_ADMIN_USERNAME",
  "INITIAL_ADMIN_NAME",
  "INITIAL_ADMIN_PASSWORD",
];

function withInitialAdminEnvironment(values, callback) {
  const previousValues = Object.fromEntries(
    initialAdminVariables.map((key) => [key, process.env[key]]),
  );
  for (const key of initialAdminVariables) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  try {
    callback();
  } finally {
    for (const key of initialAdminVariables) {
      if (previousValues[key] === undefined) delete process.env[key];
      else process.env[key] = previousValues[key];
    }
  }
}

test("exige credenciales configuradas para inicializar una base nueva", () => {
  withInitialAdminEnvironment({}, () => {
    assert.throws(
      () => createInitialDb(),
      /INITIAL_ADMIN_USERNAME, INITIAL_ADMIN_NAME y una INITIAL_ADMIN_PASSWORD/,
    );
  });
  withInitialAdminEnvironment(
    {
      INITIAL_ADMIN_USERNAME: "admin-prueba",
      INITIAL_ADMIN_NAME: "Administración de prueba",
      INITIAL_ADMIN_PASSWORD: "demasiado-corta",
    },
    () => {
      assert.throws(
        () => createInitialDb(),
        /INITIAL_ADMIN_USERNAME, INITIAL_ADMIN_NAME y una INITIAL_ADMIN_PASSWORD/,
      );
    },
  );
});

test("crea únicamente la cuenta administradora configurada", () => {
  withInitialAdminEnvironment(
    {
      INITIAL_ADMIN_USERNAME: "admin-prueba",
      INITIAL_ADMIN_NAME: "Administración de prueba",
      INITIAL_ADMIN_PASSWORD: "clave-inicial-de-prueba-larga-2026",
    },
    () => {
      const baseInicial = createInitialDb();

      assert.equal(baseInicial.users.length, 1);
      assert.equal(baseInicial.users[0].username, "admin-prueba");
      assert.equal(baseInicial.users[0].name, "Administración de prueba");
      assert.equal(baseInicial.users[0].role, "ADMIN");
      assert.notEqual(
        baseInicial.users[0].password.hash,
        process.env.INITIAL_ADMIN_PASSWORD,
      );
      assert.deepEqual(baseInicial.employees, []);
      assert.equal(baseInicial.settings.directoryCompany, "");
      assert.equal(baseInicial.settings.directoryAfterHoursEnabled, false);
    },
  );
});
