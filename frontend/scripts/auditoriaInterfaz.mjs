// Auditoría estática de la interfaz: detecta botones/páginas/selectores/endpoints
// que no tienen contraparte en el HTML o en el servidor.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directorioScript = path.dirname(fileURLToPath(import.meta.url));
const directorioInterfazAnterior = path.resolve(directorioScript, "../legacy");
const archivoServidor = path.resolve(
  directorioScript,
  "../../backend/src/legacy/servidor.js",
);
const html = fs.readFileSync(
  path.join(directorioInterfazAnterior, "index.html"),
  "utf8",
);
const js = fs.readFileSync(
  path.join(directorioInterfazAnterior, "aplicacion.js"),
  "utf8",
);
const server = fs.readFileSync(archivoServidor, "utf8");

const htmlIds = new Map();
for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
  htmlIds.set(match[1], (htmlIds.get(match[1]) || 0) + 1);
}
const duplicateIds = [...htmlIds.entries()].filter(([, count]) => count > 1);

const selectorCalls = [];
const selectorPattern =
  /(?:getElement|getElements|querySelector|querySelectorAll)\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
for (const match of js.matchAll(selectorPattern)) {
  selectorCalls.push(match[1]);
}
const missingIds = new Map();
for (const selector of selectorCalls) {
  const idMatch = selector.match(/#([A-Za-z0-9_-]+)/);
  if (!idMatch) continue;
  if (!htmlIds.has(idMatch[1])) {
    missingIds.set(idMatch[1], (missingIds.get(idMatch[1]) || 0) + 1);
  }
}

const navPages = new Set();
for (const match of html.matchAll(/data-page="([^"]+)"/g)) navPages.add(match[1]);
const pageSections = new Set();
for (const match of html.matchAll(/id="page-([^"]+)"/g)) pageSections.add(match[1]);
const navWithoutPage = [...navPages].filter((page) => !pageSections.has(page));
const pageWithoutNav = [...pageSections].filter((page) => !navPages.has(page));

const gotoPages = new Set();
for (const match of js.matchAll(/data-goto="([^"]+)"/g)) gotoPages.add(match[1]);
const gotoWithoutPage = [...gotoPages].filter((page) => !pageSections.has(page));

const buttonTags = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
const classifyButton = (tag) => {
  const id = tag.match(/\bid="([^"]+)"/)?.[1];
  const page = tag.match(/\bdata-page="([^"]+)"/)?.[1];
  const action = tag.match(/\bdata-action="([^"]+)"/)?.[1];
  const type = tag.match(/\btype="([^"]+)"/)?.[1];
  const classes = tag.match(/\bclass="([^"]+)"/)?.[1]?.split(/\s+/) || [];
  if (id) return js.includes(id) ? "id" : "id-sin-uso";
  if (page) return js.includes("data-page") ? "data-page" : "data-page-sin-handler";
  if (action) return js.includes(action) ? "data-action" : "data-action-sin-uso";
  if (type === "submit") return js.includes("submit") ? "submit" : "submit-sin-handler";
  if (classes.some((cls) => js.includes(`.${cls}`))) return "clase";
  return "sin-clasificar";
};
const buttonBuckets = new Map();
for (const tag of buttonTags) {
  const kind = classifyButton(tag);
  if (!buttonBuckets.has(kind)) buttonBuckets.set(kind, []);
  buttonBuckets.get(kind).push(tag.replace(/\s+/g, " ").slice(0, 160));
}

const serverNormalized = server.replace(/\\\//g, "/");
const apiCalls = new Map();
const apiPattern = /\bapi\(\s*["'`]([^"'`]+)["'`]/g;
for (const match of js.matchAll(apiPattern)) {
  let route = match[1];
  if (route.startsWith("http")) continue;
  route = route.replace(/\$\{[^}]+\}/g, ":param").split("?")[0];
  if (!route.startsWith("/api")) continue;
  const methodMatch = js
    .slice(match.index, match.index + 400)
    .match(/method:\s*["'](GET|POST|PATCH|DELETE|PUT)["']/);
  const method = methodMatch ? methodMatch[1] : "GET";
  apiCalls.set(`${method} ${route}`, (apiCalls.get(`${method} ${route}`) || 0) + 1);
}
const unmatchedApi = [];
for (const [key] of apiCalls) {
  const [method, route] = key.split(" ");
  const exact = serverNormalized.includes(`pathname === "${route}"`);
  const base = route.split("/:param")[0];
  const dynamic = base !== route && serverNormalized.includes(`${base}/`);
  const anyRoute = serverNormalized.includes(`"${route}"`);
  if (!exact && !dynamic && !anyRoute) unmatchedApi.push(key);
}

const report = {
  totalIds: htmlIds.size,
  duplicateIds,
  selectorsAnalizados: selectorCalls.length,
  idsReferenciadosSinElemento: [...missingIds.entries()],
  navPaginas: [...navPages],
  navSinSeccion: navWithoutPage,
  seccionesSinNav: pageWithoutNav,
  destinoDataGotoSinSeccion: gotoWithoutPage,
  botones: Object.fromEntries(
    [...buttonBuckets.entries()].map(([kind, list]) => [kind, list.length]),
  ),
  botonesDetalle: Object.fromEntries(
    [...buttonBuckets.entries()]
      .filter(([kind]) => kind !== "id" && kind !== "data-page")
      .map(([kind, list]) => [kind, list]),
  ),
  apiLlamadas: [...apiCalls.entries()].map(([key, count]) => `${key} (x${count})`),
  apiSinRutaEnServidor: unmatchedApi,
};

console.log(JSON.stringify(report, null, 2));
