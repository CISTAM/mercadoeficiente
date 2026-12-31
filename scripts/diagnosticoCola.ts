// Mira qué tiene la base y qué elige la cola de detalles. Solo lee.
//
// Nace de esto: tras arreglar el 429 la ingesta pasó a traer 211 detalles por
// corrida, y el directorio siguió mostrando "0 abiertas" en todas sus filas.
// Las licitaciones con detalle guardado están todas cerradas o adjudicadas,
// mientras las que el buscador muestra como abiertas no tienen detalle. La
// sospecha es que el listado de "activas" marca como publicadas licitaciones
// ya cerradas y no trae su fecha de cierre, así que el criterio que prioriza
// las abiertas no distingue nada. Esto lo confirma o lo descarta.
//
// No escribe nada: solo cuenta y muestra los primeros de la cola.
//
//   DATABASE_URL=... node --experimental-strip-types scripts/diagnosticoCola.ts

import { cerrarDb, db } from "../lib/db.ts";
import { esPrincipal } from "./cli.ts";

if (esPrincipal(import.meta.url)) {
  try {
    const sql = db();

    const [conteos] = await sql<
      {
        total: number;
        con_detalle: number;
        sin_detalle: number;
        sin_fecha: number;
        sin_fecha_ni_detalle: number;
        abiertas: number;
        abiertas_con_detalle: number;
        abiertas_sin_fecha: number;
      }[]
    >`
      select count(*)::int as total,
             count(*) filter (where detalle is not null)::int as con_detalle,
             count(*) filter (where detalle_en is null)::int as sin_detalle,
             count(*) filter (where fecha_cierre is null)::int as sin_fecha,
             count(*) filter (where fecha_cierre is null and detalle_en is null)::int as sin_fecha_ni_detalle,
             -- El criterio con que el sitio cuenta una licitación como abierta.
             count(*) filter (where codigo_estado = 5 and (fecha_cierre is null or fecha_cierre > now()))::int as abiertas,
             count(*) filter (where codigo_estado = 5 and (fecha_cierre is null or fecha_cierre > now()) and detalle is not null)::int as abiertas_con_detalle,
             count(*) filter (where codigo_estado = 5 and fecha_cierre is null)::int as abiertas_sin_fecha
      from licitaciones`;

    // Abiertas de verdad: con fecha y todavía en el futuro, no por fecha nula.
    const [ciertas] = await sql<{ con_fecha_futura: number; con_detalle: number }[]>`
      select count(*)::int as con_fecha_futura,
             count(*) filter (where detalle is not null)::int as con_detalle
      from licitaciones
      where codigo_estado = 5 and fecha_cierre > now()`;

    const estados = await sql<{ codigo_estado: number | null; estado: string | null; n: number; con_fecha: number }[]>`
      select codigo_estado, mode() within group (order by estado) as estado,
             count(*)::int as n,
             count(*) filter (where fecha_cierre is not null)::int as con_fecha
      from licitaciones group by codigo_estado order by n desc`;

    // Lo que la próxima corrida pediría, en su orden real.
    const cola = await sql<{ codigo: string; codigo_estado: number | null; fecha_cierre: Date | null }[]>`
      select codigo, codigo_estado, fecha_cierre from licitaciones
      where detalle_en is null
         or (codigo_estado = 5 and detalle_en < now() - interval '24 hours')
      order by detalle_en nulls first,
               (codigo_estado = 5 and (fecha_cierre is null or fecha_cierre > now())) desc,
               fecha_cierre asc nulls last
      limit 15`;

    console.log(JSON.stringify({ conteos, abiertas_de_verdad: ciertas }, null, 2));
    console.log("\nPor estado:");
    for (const e of estados) {
      console.log(`  ${e.codigo_estado ?? "null"} ${e.estado ?? ""}: ${e.n} (con fecha de cierre: ${e.con_fecha})`);
    }
    console.log("\nLos 15 primeros de la cola, en su orden:");
    for (const c of cola) {
      const cierre = c.fecha_cierre ? c.fecha_cierre.toISOString().slice(0, 16) : "sin fecha";
      console.log(`  ${c.codigo} estado ${c.codigo_estado ?? "null"} cierre ${cierre}`);
    }
  } catch (error) {
    // Nunca imprimir la URL de conexión: solo el mensaje.
    console.error("Diagnóstico fallido:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await cerrarDb();
  }
}
