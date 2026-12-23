// CASA CENTRAL: trabajos sin pliego ni presupuesto (pedido de José, 18/12/2026).
//
// En la oficina se hacen trabajos de albañilería: se hace el trabajo y se paga.
// El contratista se carga sin orden de compra y cada certificado se arma con
// los ítems del glosario (catálogo general), con cantidad y precio. Nada es
// "adicional" ni pide confirmación: nada estaba acordado.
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
const sql = async (q, replacements) => { const [r] = await sequelize.query(q, { replacements }); return r; };
const id = async () => (await sql("SELECT LAST_INSERT_ID() id"))[0].id;

const SUF = "CC" + Date.now().toString().slice(-6);
const hoy = (() => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`; })();
let obraId = null, obraComun = null;
const subs = [];
const glosario = {};

try {
  console.log("=== La casa central existe ===");
  const [cc] = await sql("SELECT id, nombre FROM obras WHERE es_casa_central = 1 ORDER BY id LIMIT 1");
  check("la migración dejó una obra de casa central", !!cc, "→ ninguna");
  // La prueba usa una propia, para no tocar la de la base.
  await sql(`INSERT INTO obras (nombre, es_casa_central, solo_costo_total, createdAt, updatedAt) VALUES (?, 1, 0, NOW(), NOW())`, [`Casa central ${SUF}`]);
  obraId = await id();
  await sql(`INSERT INTO obras (nombre, solo_costo_total, createdAt, updatedAt) VALUES (?, 0, NOW(), NOW())`, [`Obra común ${SUF}`]);
  obraComun = await id();
  let r = await req("GET", `/obras/${obraId}`);
  check("la obra dice que es la casa central", r.data?.es_casa_central === true || r.data?.es_casa_central === 1, `→ ${JSON.stringify(r.data)}`);

  for (const [k, nombre, unidad] of [["rev", "Revoque grueso", "m2"], ["con", "Contrapiso", "m2"]]) {
    await sql(`INSERT INTO itemgenerals (nombre, unidadMedida, createdAt, updatedAt) VALUES (?, ?, NOW(), NOW())`, [`${nombre} ${SUF}`, unidad]);
    glosario[k] = await id();
  }

  console.log("\n=== El contratista, sin orden de compra ===");
  r = await req("POST", `/obras/${obraComun}/subcontratos`, { subcontratista: `Sin ítems ${SUF}`, items: [] });
  check("en una obra común la OC sigue pidiendo ítems", r.status === 400, `→ ${r.status}`);
  r = await req("POST", `/obras/${obraId}/subcontratos`, { subcontratista: `Gómez ${SUF}`, cuit: "20-11111111-2", periodicidad: "quincenal", items: [] });
  check("en la casa central se carga solo con sus datos", r.status === 201, `→ ${r.status} ${r.data?.message}`);
  const subId = r.data?.id;
  subs.push(subId);
  const base = `/obras/${obraId}/subcontratos/${subId}`;

  r = await req("GET", `${base}/certificados/nuevo`);
  check("la planilla nueva dice que es de casa central y viene sin renglones", r.data?.casa_central === true && Array.isArray(r.data?.lineas) && r.data.lineas.length === 0,
    `→ ${JSON.stringify({ cc: r.data?.casa_central, l: r.data?.lineas })}`);

  console.log("\n=== El certificado, con ítems del glosario ===");
  const periodo = { desde: "2026-12-01", hasta: "2026-12-14", fecha: hoy };
  r = await req("POST", `${base}/certificados`, { ...periodo, lineas: [{ item_general_id: 99999999, cantidad: 1, precio_unitario: 10 }] });
  check("un ítem que no está en el glosario no", r.status === 400 && /glosario/.test(r.data?.message || ""), `→ ${r.status} ${r.data?.message}`);
  r = await req("POST", `${base}/certificados`, { ...periodo, lineas: [{ item_general_id: glosario.rev, cantidad: 1, precio_unitario: 10 }, { item_general_id: glosario.rev, cantidad: 2, precio_unitario: 10 }] });
  check("el mismo ítem dos veces no", r.status === 400 && /dos veces/.test(r.data?.message || ""), `→ ${r.data?.message}`);
  r = await req("POST", `${base}/certificados`, { ...periodo, lineas: [{ item_general_id: glosario.rev, cantidad: 0, precio_unitario: 10 }] });
  check("sin cantidad no", r.status === 400 && /cantidad/.test(r.data?.message || ""), `→ ${r.data?.message}`);
  r = await req("POST", `${base}/certificados`, { ...periodo, lineas: [] });
  check("vacío no", r.status === 400 && /vacío/.test(r.data?.message || ""), `→ ${r.data?.message}`);

  // 30 m2 × 9.000 + 10 m2 × 7.000 = 340.000, menos 40.000 de adelanto = 300.000.
  r = await req("POST", `${base}/certificados`, {
    ...periodo,
    lineas: [{ item_general_id: glosario.rev, cantidad: 30, precio_unitario: 9000 }, { item_general_id: glosario.con, cantidad: 10, precio_unitario: 7000 }],
    descuentos: [{ tipo: "adelanto", concepto: "Adelanto", importe: 40000 }],
  });
  check("se emite sin pedir confirmar adicionales", r.status === 201 && (r.data?.adicionales_registrados || []).length === 0, `→ ${r.status} ${r.data?.message}`);
  const cert1 = r.data?.id;

  r = await req("GET", `${base}/certificados/${cert1}`);
  const rev = r.data?.lineas?.find((l) => l.item_general_id === glosario.rev);
  check("trae sus dos renglones", r.data?.lineas?.length === 2, `→ ${JSON.stringify(r.data?.lineas)}`);
  check("cada uno con el nombre y la unidad del glosario", rev?.descripcion === `Revoque grueso ${SUF}` && rev?.unidad === "m2" && cerca(rev?.importe, 270000), `→ ${JSON.stringify(rev)}`);
  check("certificado $ 340.000 y a pagar $ 300.000", cerca(r.data?.totales?.importe?.actual, 340000) && cerca(r.data?.totales?.a_pagar, 300000),
    `→ ${JSON.stringify(r.data?.totales?.importe)} ${r.data?.totales?.a_pagar}`);

  let det = (await req("GET", base)).data;
  check("el detalle dice que es de casa central", det?.casa_central === true);
  check("los ítems no son adicionales", det?.items?.length === 2 && det.items.every((i) => i.origen === "contrato" && !i.tipo_adicional && i.creado_en_certificado_id === cert1),
    `→ ${JSON.stringify(det?.items?.map((i) => [i.origen, i.tipo_adicional, i.creado_en_certificado_id]))}`);
  check("el resumen suma lo certificado, sin adicionales", cerca(det?.resumen?.totales?.certificado, 340000) && det?.resumen?.totales?.renglones_nuevos === 0,
    `→ ${JSON.stringify(det?.resumen?.totales)}`);

  console.log("\n=== Se paga, y la corrección no puede dejarlo pagado de más ===");
  r = await req("POST", `${base}/pagos`, { certificado_id: cert1, fecha: hoy, importe: 300000, forma: "transferencia", numero: "OP-1" });
  check("se paga el certificado", r.status === 201, `→ ${r.status} ${r.data?.message}`);
  r = await req("PUT", `${base}/certificados/${cert1}`, {
    ...periodo, lineas: [{ item_general_id: glosario.rev, cantidad: 20, precio_unitario: 9000 }, { item_general_id: glosario.con, cantidad: 10, precio_unitario: 7000 }],
    descuentos: [{ tipo: "adelanto", concepto: "Adelanto", importe: 40000 }],
  });
  check("bajarlo por debajo de lo pagado no", r.status === 400 && /ya se le pagaron/.test(r.data?.message || ""), `→ ${r.status} ${r.data?.message}`);
  r = await req("GET", `${base}/certificados/${cert1}`);
  check("y quedó como estaba", r.data?.lineas?.length === 2 && cerca(r.data?.totales?.a_pagar, 300000), `→ ${r.data?.totales?.a_pagar}`);

  r = await req("PUT", `${base}/certificados/${cert1}`, {
    ...periodo, lineas: [{ item_general_id: glosario.rev, cantidad: 35, precio_unitario: 9000 }, { item_general_id: glosario.con, cantidad: 10, precio_unitario: 7000 }],
    descuentos: [{ tipo: "adelanto", concepto: "Adelanto", importe: 40000 }],
  });
  check("una corrección que lo sube se guarda", r.status === 200, `→ ${r.status} ${r.data?.message}`);
  r = await req("GET", `${base}/certificados/${cert1}`);
  check("con el renglón corregido", cerca(r.data?.lineas?.find((l) => l.item_general_id === glosario.rev)?.cantidad, 35) && cerca(r.data?.totales?.a_pagar, 345000),
    `→ ${r.data?.totales?.a_pagar}`);
  det = (await req("GET", base)).data;
  check("sin dejar ítems sueltos de la versión anterior", det?.items?.length === 2, `→ ${det?.items?.length}`);

  console.log("\n=== El siguiente, otra vez con el mismo ítem ===");
  r = await req("POST", `${base}/certificados`, {
    desde: "2026-12-15", hasta: "2026-12-28", fecha: hoy, lineas: [{ item_general_id: glosario.rev, cantidad: 5, precio_unitario: 9500 }],
  });
  check("se emite el N° 2", r.status === 201 && r.data?.numero === 2, `→ ${r.status} ${r.data?.message}`);
  const cert2 = r.data?.id;
  r = await req("GET", `${base}/certificados/${cert2}`);
  check("trae solo su renglón, con su precio", r.data?.lineas?.length === 1 && cerca(r.data?.lineas?.[0]?.importe, 47500), `→ ${JSON.stringify(r.data?.lineas)}`);
  r = await req("GET", `${base}/certificados/${cert1}`);
  check("y el N° 1 no cambió", r.data?.lineas?.length === 2 && cerca(r.data?.totales?.a_pagar, 345000), `→ ${r.data?.totales?.a_pagar}`);

  r = await req("DELETE", `${base}/certificados/${cert2}`);
  check("el último se elimina", r.status === 200, `→ ${r.status} ${r.data?.message}`);
  det = (await req("GET", base)).data;
  check("y se lleva su renglón", det?.items?.length === 2 && det.certificados.length === 1, `→ ${det?.items?.length} ${det?.certificados?.length}`);

  console.log("\n=== Corregir los datos del contratista no toca lo certificado ===");
  r = await req("PUT", base, { subcontratista: `Gómez, Luis ${SUF}`, cuit: "20-11111111-2", periodicidad: "quincenal", items: [] });
  check("se corrigen", r.status === 200, `→ ${r.status} ${r.data?.message}`);
  det = (await req("GET", base)).data;
  check("con el nombre nuevo y los mismos ítems", det?.subcontrato?.subcontratista === `Gómez, Luis ${SUF}` && det?.items?.length === 2, `→ ${det?.items?.length}`);
} catch (e) {
  console.error("EXPLOTO:", e.message, e.stack?.split("\n")[1]); fail++;
} finally {
  console.log("\nLimpiando...");
  for (const s of subs.filter(Boolean)) {
    await sql(`DELETE FROM subcontrato_pagos WHERE subcontrato_id = ${s}`);
    await sql(`DELETE FROM subcontrato_descuentos WHERE certificado_id IN (SELECT id FROM subcontrato_certificados WHERE subcontrato_id = ${s})`);
    await sql(`DELETE FROM subcontrato_certificado_items WHERE certificado_id IN (SELECT id FROM subcontrato_certificados WHERE subcontrato_id = ${s})`);
    await sql(`DELETE FROM subcontrato_certificados WHERE subcontrato_id = ${s}`);
    await sql(`DELETE FROM subcontrato_items WHERE subcontrato_id = ${s}`);
    await sql(`DELETE FROM subcontratos WHERE id = ${s}`);
  }
  for (const o of [obraId, obraComun].filter(Boolean)) {
    await sql(`DELETE FROM subcontratos WHERE obra_id = ${o}`);
    await sql(`DELETE FROM obras WHERE id = ${o}`);
  }
  await sql(`DELETE FROM itemgenerals WHERE nombre LIKE ?`, [`%${SUF}`]);
  const [q] = await sql(`SELECT COUNT(*) n FROM obras WHERE nombre LIKE ?`, [`%${SUF}`]);
  check("no quedó basura de prueba", Number(q.n) === 0, `→ ${q.n}`);
  console.log(`\n${"=".repeat(52)}\n${ok} pasaron, ${fail} fallaron`);
  await sequelize.close();
  process.exit(fail ? 1 : 0);
}
