// Ingesta de Compra Ágil hacia Postgres.
//
// Decisión del dueño, 2026-12-27: **el listado siempre, el detalle con
// presupuesto.** Cada corrida:
//   1. Recorre el listado de `publicada` entero. Son unas 1.900 compras, que a
//      50 por página salen en ~38 consultas: baratísimo, y deja la lista al día
//      con todo lo que se puede mostrar sin detalle.
//   2. Pide el detalle de las que no lo tienen, con un tope por corrida, para
//      traer los `productos_solicitados` con su UNSPSC, que valen el 45 % del
//      calce. Una compra ágil cierra en 2 a 5 días, así que alcanza a tener sus
//      productos antes de cerrar.
//
// La cuota se cuenta en su propia columna de `consultas_api`, aparte de la de
// licitaciones: es el mismo ticket, pero no sabemos si las dos API comparten
// las 10.000 diarias —la guía no lo dice y la respuesta no trae cabeceras de
// cuota—, así que además de su tope diario se exige que la suma de ambas no
// pase un techo común. Prudencia, no certeza.
import {
  detallar,
  ErrorCompraAgil,
  filaCompraAgil,
  listar,
  MAX_POR_PAGINA,
  productosDeCompraAgil,
  type Fetch,
  type ItemCA,
} from "./compraAgil.ts";
import type { Sql } from "./db.ts";
import { diaChile } from "./fechas.ts";

export type OpcionesIngestaCA = {
  sql: Sql;
  ticket: string;
  fetch?: Fetch;
  /** Consultas máximas en esta corrida, listado incluido. */
  presupuesto?: number;
  /** Tope diario propio de Compra Ágil. */
  limiteDiario?: number;
  /** Techo para licitaciones + Compra Ágil juntas, bajo las 10.000 del ticket. */
  topeCombinado?: number;
  /** Páginas máximas del listado, para que no se coma la corrida entera. */
  maxPaginas?: number;
  pausaMs?: number;
  maxErroresSeguidos?: number;
  ahora?: () => Date;
  log?: (mensaje: string) => void;
};

export type ResumenIngestaCA = {
  consultas: number;
  paginas: number;
  enListado: number;
  nuevas: number;
  detalladas: number;
  productos: number;
  errores: number;
  cortadaPor: string | null;
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function consultasCompraAgilHoy(sql: Sql, ahora: Date): Promise<{ compraAgil: number; total: number }> {
  const [fila] = await sql<{ usadas: number; usadas_compra_agil: number }[]>`
    select usadas, usadas_compra_agil from consultas_api where dia = ${diaChile(ahora)}::date`;
  const compraAgil = fila?.usadas_compra_agil ?? 0;
  return { compraAgil, total: (fila?.usadas ?? 0) + compraAgil };
}

async function registrarConsultas(sql: Sql, ahora: Date, cantidad: number): Promise<void> {
  if (cantidad <= 0) return;
  await sql`
    insert into consultas_api (dia, usadas, usadas_compra_agil) values (${diaChile(ahora)}::date, 0, ${cantidad})
    on conflict (dia) do update set usadas_compra_agil = consultas_api.usadas_compra_agil + excluded.usadas_compra_agil`;
}

/**
 * Inserta o actualiza lo que trae el listado. Devuelve cuántas eran nuevas.
 *
 * Un cambio de estado borra `detalle_en`, para que el detalle se vuelva a pedir:
 * una compra que pasó de publicada a cerrada ya tiene otras cosas que contar.
 */
export async function guardarListadoCA(sql: Sql, items: ItemCA[], inicio: Date): Promise<number> {
  const filas = items.map(filaCompraAgil).filter((f) => f !== null);
  // El listado puede repetir un código entre páginas si algo cambió mientras se
  // recorría: se deja el último.
  const porCodigo = new Map(filas.map((f) => [f.codigo, f]));
  const lista = [...porCodigo.values()].map((f) => ({ ...f, visto_en_listado: inicio }));
  let nuevas = 0;
  for (let i = 0; i < lista.length; i += 500) {
    const lote = lista.slice(i, i + 500);
    const resultado = await sql<{ insertada: boolean }[]>`
      insert into compras_agiles ${sql(
        lote,
        "codigo",
        "nombre",
        "id_estado",
        "estado",
        "organismo_nombre",
        "organismo_rut",
        "unidad_compra",
        "region_codigo",
        "region",
        "monto_disponible",
        "moneda",
        "llamado",
        "total_ofertas",
        "fecha_publicacion",
        "fecha_cierre",
        "fecha_ultimo_cambio",
        "visto_en_listado",
      )}
      on conflict (codigo) do update set
        nombre = excluded.nombre,
        id_estado = excluded.id_estado,
        estado = excluded.estado,
        organismo_nombre = excluded.organismo_nombre,
        organismo_rut = excluded.organismo_rut,
        unidad_compra = excluded.unidad_compra,
        region_codigo = excluded.region_codigo,
        region = excluded.region,
        monto_disponible = excluded.monto_disponible,
        moneda = excluded.moneda,
        llamado = excluded.llamado,
        total_ofertas = excluded.total_ofertas,
        fecha_publicacion = coalesce(excluded.fecha_publicacion, compras_agiles.fecha_publicacion),
        fecha_cierre = coalesce(excluded.fecha_cierre, compras_agiles.fecha_cierre),
        fecha_ultimo_cambio = excluded.fecha_ultimo_cambio,
        visto_en_listado = excluded.visto_en_listado,
        detalle_en = case
          when compras_agiles.estado is distinct from excluded.estado then null
          when compras_agiles.llamado is distinct from excluded.llamado then null
          else compras_agiles.detalle_en end,
        actualizado_en = now()
      returning (xmax = 0) as insertada`;
    nuevas += resultado.filter((r) => r.insertada).length;
  }
  return nuevas;
}

/** Guarda el detalle y reemplaza sus productos. */
export async function guardarDetalleCA(sql: Sql, detalle: ItemCA, ahora: Date): Promise<number> {
  const fila = filaCompraAgil(detalle);
  if (!fila) return 0;
  const productos = productosDeCompraAgil(detalle);
  await sql.begin(async (tx) => {
    await tx`
      insert into compras_agiles ${tx({ ...fila, detalle: tx.json(detalle as never), detalle_en: ahora, actualizado_en: ahora })}
      on conflict (codigo) do update set
        nombre = excluded.nombre,
        id_estado = excluded.id_estado,
        estado = excluded.estado,
        descripcion = excluded.descripcion,
        organismo_nombre = excluded.organismo_nombre,
        organismo_rut = excluded.organismo_rut,
        unidad_compra = excluded.unidad_compra,
        region_codigo = excluded.region_codigo,
        region = excluded.region,
        monto_disponible = excluded.monto_disponible,
        moneda = excluded.moneda,
        llamado = excluded.llamado,
        total_ofertas = excluded.total_ofertas,
        plazo_entrega_dias = excluded.plazo_entrega_dias,
        direccion_entrega = excluded.direccion_entrega,
        id_orden_compra = excluded.id_orden_compra,
        fecha_publicacion = coalesce(excluded.fecha_publicacion, compras_agiles.fecha_publicacion),
        fecha_cierre = coalesce(excluded.fecha_cierre, compras_agiles.fecha_cierre),
        fecha_ultimo_cambio = coalesce(excluded.fecha_ultimo_cambio, compras_agiles.fecha_ultimo_cambio),
        detalle = excluded.detalle,
        detalle_en = excluded.detalle_en,
        actualizado_en = excluded.actualizado_en`;
    await tx`delete from compras_agiles_productos where codigo_compra = ${fila.codigo}`;
    if (productos.length) {
      const filas = productos.map((p) => ({ ...p, codigo_compra: fila.codigo }));
      await tx`insert into compras_agiles_productos ${tx(filas)}`;
    }
  });
  return productos.length;
}

export async function ejecutarIngestaCompraAgil(opciones: OpcionesIngestaCA): Promise<ResumenIngestaCA> {
  const {
    sql,
    ticket,
    presupuesto = 150,
    limiteDiario = 1500,
    topeCombinado = 9500,
    maxPaginas = 60,
    pausaMs = 400,
    maxErroresSeguidos = 5,
  } = opciones;
  const ahora = opciones.ahora ?? (() => new Date());
  const log = opciones.log ?? (() => {});
  const resumen: ResumenIngestaCA = {
    consultas: 0,
    paginas: 0,
    enListado: 0,
    nuevas: 0,
    detalladas: 0,
    productos: 0,
    errores: 0,
    cortadaPor: null,
  };

  const inicio = ahora();
  const usadas = await consultasCompraAgilHoy(sql, inicio);
  const disponibles = Math.min(presupuesto, limiteDiario - usadas.compraAgil, topeCombinado - usadas.total);
  if (disponibles <= 0) {
    resumen.cortadaPor = limiteDiario - usadas.compraAgil <= 0 ? "límite diario de Compra Ágil" : "techo compartido con licitaciones";
    return resumen;
  }

  try {
    // ── 1. El listado de abiertas, entero ──
    const items: ItemCA[] = [];
    for (let pagina = 1; pagina <= maxPaginas; pagina++) {
      if (resumen.consultas >= disponibles) {
        resumen.cortadaPor = "presupuesto agotado en el listado";
        break;
      }
      if (pagina > 1 && pausaMs > 0) await esperar(pausaMs);
      resumen.consultas++;
      const p = await listar({ estado: "publicada", pagina, porPagina: MAX_POR_PAGINA }, { ticket, fetch: opciones.fetch });
      resumen.paginas++;
      items.push(...p.items);
      if (p.truncado && pagina === 1) {
        // No debería pasar con las abiertas (son ~1.900), pero si pasara, lo que
        // sigue está truncado y hay que saberlo en vez de creer que se recorrió
        // todo.
        log(`Aviso: el listado declara el tope de resultados, puede estar truncado.`);
      }
      if (p.items.length === 0 || pagina >= p.totalPaginas) break;
    }
    resumen.enListado = items.length;
    if (items.length) resumen.nuevas = await guardarListadoCA(sql, items, inicio);
    log(`Listado: ${items.length} abiertas en ${resumen.paginas} páginas, ${resumen.nuevas} nuevas.`);

    // Las que estaban abiertas y ya no aparecen cerraron: hay que refrescarlas
    // para que la lista no siga ofreciendo compras que ya no se pueden cotizar.
    if (resumen.paginas > 0 && !resumen.cortadaPor) {
      await sql`
        update compras_agiles set detalle_en = null, actualizado_en = now()
        where estado = 'publicada'
          and (visto_en_listado is null or visto_en_listado < ${inicio}::timestamptz)`;
    }

    // ── 2. El detalle, con lo que quede del presupuesto ──
    const pendientes = await sql<{ codigo: string }[]>`
      select codigo from compras_agiles
      where detalle_en is null
      order by fecha_cierre asc nulls last
      limit ${Math.max(0, disponibles - resumen.consultas)}`;

    let seguidos = 0;
    for (const { codigo } of pendientes) {
      if (resumen.consultas >= disponibles) break;
      if (pausaMs > 0) await esperar(pausaMs);
      try {
        resumen.consultas++;
        const detalle = await detallar(codigo, { ticket, fetch: opciones.fetch });
        if (detalle) {
          resumen.productos += await guardarDetalleCA(sql, detalle, ahora());
          resumen.detalladas++;
        } else {
          // La API no devolvió nada útil: marcarla para no reintentarla en cada
          // corrida y gastar la cuota en lo mismo.
          await sql`update compras_agiles set detalle_en = ${ahora()}::timestamptz where codigo = ${codigo}`;
        }
        seguidos = 0;
      } catch (error) {
        resumen.errores++;
        seguidos++;
        const mensaje = error instanceof Error ? error.message : String(error);
        log(`Error en ${codigo}: ${mensaje}`);
        if (error instanceof ErrorCompraAgil && (error.status === 429 || error.status === 401 || error.status >= 500)) {
          // Cuota agotada, ticket rechazado o API caída: cortar en vez de
          // seguir gastando consultas que van a fallar igual.
          resumen.cortadaPor = mensaje;
          break;
        }
        if (seguidos >= maxErroresSeguidos) {
          resumen.cortadaPor = `${seguidos} errores seguidos`;
          break;
        }
      }
    }
  } catch (error) {
    resumen.errores++;
    resumen.cortadaPor = error instanceof Error ? error.message : String(error);
  } finally {
    await registrarConsultas(sql, inicio, resumen.consultas);
  }
  return resumen;
}
