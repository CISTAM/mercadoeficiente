// Corrida de ingesta de Compra Ágil (la lanza .github/workflows/ingesta.yml).
// Uso: DATABASE_URL=... MP_API_TICKET=... npm run ingesta-compra-agil
// Variables opcionales: CA_PRESUPUESTO (150), CA_LIMITE_DIARIO (1500),
// CA_TOPE_COMBINADO (9500).
import { cerrarDb, db } from "../lib/db.ts";
import { ejecutarIngestaCompraAgil } from "../lib/ingestaCompraAgil.ts";
import { esPrincipal } from "./cli.ts";
import { migrar } from "./migrar.ts";

if (esPrincipal(import.meta.url)) {
  const ticket = process.env.MP_API_TICKET;
  if (!ticket) {
    console.error("Falta MP_API_TICKET");
    process.exit(1);
  }
  try {
    const sql = db();
    await migrar(sql);
    const resumen = await ejecutarIngestaCompraAgil({
      sql,
      ticket,
      presupuesto: Number(process.env.CA_PRESUPUESTO ?? 150),
      limiteDiario: Number(process.env.CA_LIMITE_DIARIO ?? 1500),
      topeCombinado: Number(process.env.CA_TOPE_COMBINADO ?? 9500),
      log: console.log,
    });
    console.log(JSON.stringify(resumen));
    // Si no pudo ni leer la primera página del listado, que el workflow quede
    // en rojo: eso es el ticket rechazado o la API caída, no una corrida floja.
    if (resumen.paginas === 0 && resumen.errores > 0) process.exitCode = 1;
  } catch (error) {
    // Nunca imprimir la URL ni las cabeceras: llevan el ticket.
    console.error("Ingesta de Compra Ágil fallida:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await cerrarDb();
  }
}
