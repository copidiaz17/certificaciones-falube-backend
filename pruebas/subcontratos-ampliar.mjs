// AMPLIAR UN ADICIONAL "ÍTEM NUEVO" (pedido de Falube, 23/12/2026).
//
// La OC de Isame en Plaza de la Chacarera tiene solo adicionales "ítem nuevo".
// La pantalla dejaba ampliar ("mayor cantidad") solo rubros del contrato, y
// Andrea cargó la ampliación como otro ítem nuevo: quedaron repetidos. El
// servidor ya lo aceptaba; esto lo deja escrito, con el único límite: un
// renglón no se amplía a sí mismo.
//
// Corre SOLO contra una base local de prueba. Ver pruebas/LEEME.md.
import { sequelize } from "../database.js";
import jwt from "jsonwebtoken";
import fs from "fs";
import { fileURLToPath } from "url";
import * as _path from "path";

const _RAIZ = _path.join(_path.dirname(fileURLToPath(import.meta.url)), "..");

const host = String(process.env.DB_HOST || "").toLowerCase();
if (!["localhost", "127.0.0.1"].includes(host) || !/prueba/i.test(process.env.DB_NAME || "")) {
  console.error("⛔ Solo contra una base LOCAL cuyo nombre diga 'prueba'.");
  process.exit(1);
}

const API = process.env.API_BASE || "http://localhost:3080/api";
const SECRET = fs.readFileSync(_path.join(_RAIZ, ".env"), "utf8").match(/^JWT_SECRET=(.*)$/m)[1].trim();
const TK = jwt.sign({ id: 1, email: "t@t.com", nombre: "T", rol: "admin" }, SECRET, { expiresIn: "1h" });

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };
const cerca = (a, b, tol = 0.02) => a != null && Math.abs(Number(a) - Number(b)) < tol;
const req = async (m, ruta, body) => {
  const r = await fetch(API + ruta, {
    method: m, headers: { Authorization: `Bearer ${TK}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
};
const sql = async (q) => (await sequelize.query(q))[0];

const SUF = "AM" + Date.now().toString().slice(-6);
let obraId = null, subId = null;

// La OC tal como la devuelve el detalle, lista para mandarla de vuelta.
const comoOC = (items) => items.map((it) => ({
  id: it.id, pliego_item_id: it.pliego_item_id, numero: it.numero, descripcion: it.descripcion, unidad: it.unidad,
  cantidad: it.cantidad, precio_unitario: it.precio_unitario, origen: it.origen,
  tipo_adicional: it.tipo_adicional, item_origen_id: it.item_origen_id,
}));

try {
  console.log("=== Una OC hecha solo de ítems nuevos, como la de Isame ===");
  await sql(`INSERT INTO obras (nombre, solo_costo_total, createdAt, updatedAt) VALUES ('AMPLIAR ${SUF}', 0, NOW(), NOW())`);
  obraId = (await sql("SELECT LAST_INSERT_ID() id"))[0].id;
  const cabecera = { subcontratista: `Isame ${SUF}`, numero_oc: "4", fecha_inicio: "2026-11-17", periodicidad: "semanal" };
  let r = await req("POST", `/obras/${obraId}/subcontratos`, {
    ...cabecera,
    items: [
      { numero: "11.14", descripcion: "HORAS DE MAQUINA RELLENO Y COMPACTACION", unidad: "HS", cantidad: 39.5, precio_unitario: 90000, origen: "adicional", tipo_adicional: "nuevo" },
      { numero: "11.15", descripcion: "DEMOLICION Y TRASLADO DE ESCOMBROS", unidad: "M3", cantidad: 45, precio_unitario: 14000, origen: "adicional", tipo_adicional: "nuevo" },
    ],
  });
  check("se crea con dos adicionales ítem nuevo", r.status === 201, `→ ${r.status} ${r.data?.message}`);
  subId = r.data?.id;
  const base = `/obras/${obraId}/subcontratos/${subId}`;
  let det = (await req("GET", base)).data;
  const horas = det.items.find((i) => i.numero === "11.14");

  console.log("\n=== La ampliación, como mayor cantidad de un ítem nuevo ===");
  r = await req("PUT", base, { ...cabecera, items: [...comoOC(det.items), {
    numero: "11.14", descripcion: "HORAS DE MAQUINA RELLENO Y COMPACTACION (ampliación)", unidad: "HS", cantidad: 35, precio_unitario: 90000,
    origen: "adicional", tipo_adicional: "de_mas", item_origen_id: horas.id,
  }] });
  check("se acepta ampliar un adicional ítem nuevo", r.status === 200, `→ ${r.status} ${r.data?.message}`);
  det = (await req("GET", base)).data;
  const amp = det.resumen.items.find((i) => /ampliación/.test(i.descripcion));
  check("queda como mayor cantidad de las horas de máquina", amp?.clase === "de_mas" && amp?.rubro_origen === "HORAS DE MAQUINA RELLENO Y COMPACTACION",
    `→ ${JSON.stringify(amp)}`);
  check("el acordado suma las 35 horas", cerca(det.resumen.totales.contrato, 39.5 * 90000 + 45 * 14000 + 35 * 90000), `→ ${det.resumen.totales.contrato}`);

  const itemAmp = det.items.find((i) => /ampliación/.test(i.descripcion));
  r = await req("PUT", base, { ...cabecera, items: comoOC(det.items).map((i) => (i.id === itemAmp.id ? { ...i, item_origen_id: itemAmp.id } : i)) });
  check("un renglón no se amplía a sí mismo", r.status === 400 && /sí mismo/.test(r.data?.message || ""), `→ ${r.status} ${r.data?.message}`);

  console.log("\n=== Un ítem nuevo cargado de más se puede pasar a ampliación ===");
  // Lo que hizo Andrea: la ampliación cargada como otro ítem nuevo, repetido.
  r = await req("PUT", base, { ...cabecera, items: [...comoOC(det.items), {
    numero: "11.15", descripcion: "DEMOLICION Y TRASLADO DE ESCOMBROS", unidad: "M3", cantidad: 75, precio_unitario: 14000,
    origen: "adicional", tipo_adicional: "nuevo",
  }] });
  det = (await req("GET", base)).data;
  const [demo, repetido] = det.items.filter((i) => i.descripcion === "DEMOLICION Y TRASLADO DE ESCOMBROS");
  check("quedó repetido, como ítem nuevo", repetido?.tipo_adicional === "nuevo", `→ ${JSON.stringify(repetido)}`);
  r = await req("PUT", base, { ...cabecera, items: comoOC(det.items).map((i) => (i.id === repetido.id ? { ...i, tipo_adicional: "de_mas", item_origen_id: demo.id } : i)) });
  check("se corrige a mayor cantidad de la demolición", r.status === 200, `→ ${r.status} ${r.data?.message}`);
  det = (await req("GET", base)).data;
  const corregido = det.resumen.items.find((i) => i.id === repetido.id);
  check("y la planilla lo dice", corregido?.clase === "de_mas" && corregido?.rubro_origen === "DEMOLICION Y TRASLADO DE ESCOMBROS", `→ ${JSON.stringify(corregido)}`);

  console.log("\n=== En el certificado, lo de más en su renglón ===");
  r = await req("POST", `${base}/certificados`, { desde: "2026-11-17", hasta: "2026-11-21", items: [{ subcontrato_item_id: horas.id, cantidad: 80 }] });
  check("certificar más de lo acordado en el renglón pide confirmar la mayor cantidad", r.status === 409 && r.data?.extras?.[0]?.tipo === "de_mas",
    `→ ${r.status} ${JSON.stringify(r.data?.extras)}`);
} catch (e) {
  console.error("EXPLOTO:", e.message, e.stack?.split("\n")[1]); fail++;
} finally {
  console.log("\nLimpiando...");
  if (subId) {
    await sql(`DELETE FROM subcontrato_certificado_items WHERE certificado_id IN (SELECT id FROM subcontrato_certificados WHERE subcontrato_id = ${subId})`);
    await sql(`DELETE FROM subcontrato_certificados WHERE subcontrato_id = ${subId}`);
    await sql(`DELETE FROM subcontrato_items WHERE subcontrato_id = ${subId}`);
    await sql(`DELETE FROM subcontratos WHERE id = ${subId}`);
  }
  if (obraId) await sql(`DELETE FROM obras WHERE id = ${obraId}`);
  const [q] = await sql(`SELECT COUNT(*) n FROM obras WHERE nombre LIKE '%${SUF}%'`);
  check("no quedó basura de prueba", Number(q.n) === 0, `→ ${q.n}`);
  console.log(`\n${"=".repeat(52)}\n${ok} pasaron, ${fail} fallaron`);
  await sequelize.close();
  process.exit(fail ? 1 : 0);
}
