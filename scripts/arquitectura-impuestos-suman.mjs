// Los certificados de Arquitectura de la Provincia cargados antes del
// 03/11/2026 quedaron con el total mal: el servidor restaba el IVA y los
// ingresos brutos en vez de sumarlos (ver calcularTotales en
// routes/certificaciones.js). Los importes de cada concepto están bien; lo
// que falla es el total. Esto lo rehace como subtotal + gastos generales +
// beneficios + IVA + ingresos brutos.
//
// Sin --aplicar solo muestra lo que cambiaría. Correrlo después de desplegar
// el servidor nuevo: con el viejo, editar un certificado lo volvería a restar.
//
//   node scripts/arquitectura-impuestos-suman.mjs            (ensayo)
//   node scripts/arquitectura-impuestos-suman.mjs --aplicar

import { sequelize } from "../database.js";

const aplicar = process.argv.includes("--aplicar");
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const pesos = (n) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

try {
  const [certs] = await sequelize.query(
    `SELECT c.id, c.numero_certificado, c.fecha_certificacion, c.anulada, o.nombre AS obra,
            c.subtotal, c.gastos_generales, c.beneficios, c.iva, c.ingresos_brutos, c.total_neto
       FROM certificaciones c JOIN obras o ON o.id = c.obra_id
      WHERE o.reparticion = 'direccion_arquitectura'
      ORDER BY o.nombre, c.fecha_certificacion, c.id`
  );
  const cambian = certs
    .map((c) => ({
      ...c,
      nuevo: r2(Number(c.subtotal) + Number(c.gastos_generales) + Number(c.beneficios) + Number(c.iva) + Number(c.ingresos_brutos)),
    }))
    .filter((c) => Math.abs(c.nuevo - Number(c.total_neto)) >= 0.005);

  console.log(`Base: ${sequelize.config.database} · ${certs.length} certificados de Arquitectura · ${cambian.length} con el total a corregir\n`);
  for (const c of cambian) {
    console.log(`  ${c.obra} · N° ${c.numero_certificado} (${c.fecha_certificacion})${c.anulada ? " · anulado" : ""}: ` +
      `$ ${pesos(c.total_neto)} → $ ${pesos(c.nuevo)}`);
  }

  if (!aplicar) {
    console.log("\nEnsayo: no se cambió nada. Para corregirlos, --aplicar.");
  } else if (cambian.length) {
    await sequelize.transaction(async (transaction) => {
      for (const c of cambian) {
        await sequelize.query("UPDATE certificaciones SET total_neto = ? WHERE id = ?", { replacements: [c.nuevo, c.id], transaction });
      }
    });
    console.log(`\nCorregidos ${cambian.length}.`);
  }
} catch (e) {
  console.error("FALLÓ:", e.message);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
