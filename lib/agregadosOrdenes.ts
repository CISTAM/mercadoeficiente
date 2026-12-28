// Agregados de órdenes de compra de Compra Ágil desde el CSV mensual de Datos
// Abiertos (Fase 6, paso 4). Igual que `agregadosLicitaciones.ts`: recorre las
// filas UNA vez, filtra `EsCompraAgil = Si`, guarda solo agregados y descarta
// las filas crudas. Una fila del CSV es una línea de una orden de compra.
import { registrarArchivo } from "./archivos.ts";
import { campo, esAproximado, numeroCampo, siNo, type Tabla } from "./datosAbiertos.ts";
import type { Sql } from "./db.ts";
import { cuantil } from "./agregadosLicitaciones.ts";
import { fechaMercadoPublico } from "./fechas.ts";
import { canonizarRut } from "./perfil.ts";

/**
 * Nombres de columna posibles para cada dato, en orden de preferencia.
 *
 * Verificados contra el encabezado real del CSV de 2026-12 (79 columnas, leído
 * en CI el 2026-12-27): `Codigo`, `CodigoOrganismoPublico`, `EsCompraAgil`,
 * `codigoProductoONU`, `RutSucursal`, `precioNeto`, `totalLineaNeto`,
 * `FechaEnvio` y `FechaAceptacion` existen tal cual. Lo que sigue sin verificar
 * es el **formato** de las dos fechas, por eso `fechaCsv` acepta varios. Se
 * mantienen las alternativas por si ChileCompra renombra una columna: si falta
 * una obligatoria, `resolverColumnas` falla nombrando el encabezado recibido,
 * en vez de agregar basura.
 */
export const COLUMNAS = {
  orden: ["Codigo", "CodigoOC", "codigoOC"],
  // `CodigoOrganismoPublico` es el nombre real en el CSV (encabezado de
  // 2026-12 leído en CI): es el organismo comprador, el mismo nivel que
  // `licitaciones.organismo_codigo`, y no la unidad de compra que va dentro.
  organismo: [
    "CodigoOrganismoPublico",
    "CodigoOrganismo",
    "codigoOrganismo",
    "CodigoUnidadCompra",
    "RutUnidadCompra",
  ],
  producto: ["codigoProductoONU", "CodigoProductoONU"],
  proveedor: ["RutSucursal", "RutProveedor", "rutProveedor"],
  precio: ["precioNeto", "PrecioNeto"],
  total: ["totalLineaNeto", "TotalLineaNeto"],
  compraAgil: ["EsCompraAgil"],
  nombreOrden: ["Nombre"],
  montoOrden: ["MontoTotalOC_PesosChilenos", "MontoTotalOC", "TotalNetoOC"],
  monedaOrden: ["TipoMonedaOC"],
  estadoOrden: ["Estado"],
  envio: ["FechaEnvio"],
  aceptacion: ["FechaAceptacion"],
} as const;

type Logica = keyof typeof COLUMNAS;
const OBLIGATORIAS: Logica[] = ["orden", "organismo", "producto", "precio", "compraAgil"];

export type Resueltas = Record<Logica, string | null>;

export function resolverColumnas(indice: Record<string, number>): Resueltas {
  const r = {} as Resueltas;
  for (const k of Object.keys(COLUMNAS) as Logica[]) {
    r[k] = COLUMNAS[k].find((c) => c in indice) ?? null;
  }
  const faltan = OBLIGATORIAS.filter((k) => r[k] === null).map((k) => `${k} (${COLUMNAS[k].join(" | ")})`);
  if (faltan.length) {
    // El encabezado real va en el mensaje: sin él, cada nombre nuevo de columna
    // obliga a una corrida de CI a ciegas para averiguar cómo se llama ahora.
    const hay = Object.keys(indice).join(", ");
    throw new Error(
      `Faltan columnas en el CSV de órdenes de compra: ${faltan.join(", ")}. El CSV trae: ${hay}`,
    );
  }
  return r;
}

/**
 * Fecha del CSV a `Date`. Acepta ISO (con o sin hora) y `dd/mm/aaaa` o
 * `dd-mm-aaaa` con hora opcional. El formato real no está verificado: lo que no
 * se reconoce da `null` y la orden queda fuera del indicador de días.
 */
export function fechaCsv(texto: string | null): Date | null {
  if (!texto) return null;
  const m = texto.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, d, mes, a, h = "0", min = "0", s = "0"] = m;
    const iso = `${a}-${mes.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${min.padStart(2, "0")}:${s.padStart(2, "0")}`;
    return fechaMercadoPublico(iso);
  }
  return fechaMercadoPublico(texto);
}

export type AgregadoOrden = {
  producto: string;
  organismo: string;
  lineas: number;
  ordenes: number;
  proveedores: number;
  precioMediana: number;
  precioP25: number;
  precioP75: number;
  preciosAproximados: number;
  totalNeto: number;
};

export type DiasOrganismo = { organismo: string; ordenes: number; diasMediana: number; diasP75: number };

/**
 * Una Compra Ágil ganada por un proveedor: una fila por orden de compra.
 *
 * El RUT sale de `RutSucursal`, no de `CodigoProveedor`, que es un código
 * interno de ChileCompra y no un RUT (verificado: buscar el RUT ahí da cero
 * coincidencias sin error).
 */
export type CompraGanada = {
  codigoOrden: string;
  rut: string;
  organismo: string | null;
  nombre: string | null;
  monto: number | null;
  moneda: string | null;
  estado: string | null;
  producto: string | null;
  /** La cotización de la que viene, sacada del nombre de la orden. */
  cotizacion: string | null;
  aproximado: boolean;
  fechaEnvio: Date | null;
};

/**
 * El código de la compra ágil dentro del nombre de la orden.
 *
 * ChileCompra lo escribe en el nombre, no en una columna: "Servicio de
 * Formulación y RS Proyectos Pavimentación compra ágil: 3596-302-COT26".
 * Sin esto, la venta no se puede enlazar con la compra que la originó.
 */
export function cotizacionDeNombre(nombre: string | null): string | null {
  if (!nombre) return null;
  const m = /\b(\d{1,7}-\d{1,5}-COT\d{2})\b/i.exec(nombre);
  return m ? m[1].toUpperCase() : null;
}

export type ResultadoMesOrdenes = {
  filas: number;
  /** Líneas con `EsCompraAgil = Si` (las que entran a los agregados). */
  lineasCompraAgil: number;
  /** Órdenes distintas de Compra Ágil. */
  ordenes: number;
  productos: AgregadoOrden[];
  dias: DiasOrganismo[];
  /** Una fila por orden de Compra Ágil, para la tabla `compras_ganadas`. */
  ganadas: CompraGanada[];
};

type Grupo = { precios: number[]; aproximados: number; ruts: Set<string>; ordenes: Set<string>; total: number };

const DIA_MS = 86_400_000;

/**
 * Recorre la tabla y devuelve los agregados del mes. En memoria solo quedan los
 * precios del mes (números), conjuntos de códigos y los días de cada orden;
 * ninguna fila completa.
 */
export async function agregarMesOrdenes(tabla: Tabla): Promise<ResultadoMesOrdenes> {
  const col = resolverColumnas(tabla.indice);
  const ix = tabla.indice;
  const grupos = new Map<string, Grupo>();
  const ordenes = new Set<string>();
  // orden -> lo que ganó ese proveedor. Son ~55.600 por mes, con objetos
  // pequeños: no se guarda ninguna fila completa del CSV.
  const ganadas = new Map<string, CompraGanada & { mayor: number }>();
  // Una orden se cuenta una vez en los días aunque tenga varias líneas.
  const diasPorOrganismo = new Map<string, number[]>();
  let filas = 0;
  let lineasCompraAgil = 0;

  for await (const fila of tabla.filas) {
    filas++;
    // Solo `Si` entra: `No` y `NA` (y lo que no se entienda) quedan fuera.
    if (siNo(fila, ix, col.compraAgil!) !== true) continue;
    const orden = campo(fila, ix, col.orden!);
    const org = campo(fila, ix, col.organismo!);
    if (!orden) continue;
    lineasCompraAgil++;
    const primeraVez = !ordenes.has(orden);
    ordenes.add(orden);

    if (primeraVez && org && col.envio && col.aceptacion) {
      const envio = fechaCsv(campo(fila, ix, col.envio));
      const acepta = fechaCsv(campo(fila, ix, col.aceptacion));
      if (envio && acepta && acepta >= envio) {
        const lista = diasPorOrganismo.get(org) ?? [];
        lista.push((acepta.getTime() - envio.getTime()) / DIA_MS);
        diasPorOrganismo.set(org, lista);
      }
    }

    const prod = campo(fila, ix, col.producto!);
    const precio = numeroCampo(fila, ix, col.precio!);

    // La venta, antes del `continue` de abajo: una orden sin producto o sin
    // organismo no entra a los agregados, pero igual se la ganó alguien.
    const rutCrudo = col.proveedor ? campo(fila, ix, col.proveedor) : null;
    if (rutCrudo) {
      const rutOrden = canonizarRut(rutCrudo);
      let gan = ganadas.get(orden);
      if (!gan) {
        const nombreOrden = col.nombreOrden ? campo(fila, ix, col.nombreOrden) : null;
        gan = {
          codigoOrden: orden,
          rut: rutOrden,
          organismo: org,
          nombre: nombreOrden,
          monto: col.montoOrden ? numeroCampo(fila, ix, col.montoOrden) : null,
          moneda: col.monedaOrden ? campo(fila, ix, col.monedaOrden) : null,
          estado: col.estadoOrden ? campo(fila, ix, col.estadoOrden) : null,
          producto: null,
          cotizacion: cotizacionDeNombre(nombreOrden),
          aproximado: col.montoOrden ? esAproximado(fila, ix, col.montoOrden) : false,
          fechaEnvio: col.envio ? fechaCsv(campo(fila, ix, col.envio)) : null,
          mayor: 0,
        };
        ganadas.set(orden, gan);
      }
      // El producto de su línea más cara, igual que en `ofertas`: es la que
      // mejor describe qué vendió.
      const linea = col.total ? numeroCampo(fila, ix, col.total) : precio;
      if (prod && linea !== null && linea > gan.mayor) {
        gan.mayor = linea;
        gan.producto = prod;
      }
    }

    if (!org || !prod || precio === null || precio <= 0) continue;
    const kg = `${prod}\u0000${org}`;
    let g = grupos.get(kg);
    if (!g) {
      g = { precios: [], aproximados: 0, ruts: new Set(), ordenes: new Set(), total: 0 };
      grupos.set(kg, g);
    }
    g.precios.push(precio);
    if (esAproximado(fila, ix, col.precio!)) g.aproximados++;
    g.ordenes.add(orden);
    const rut = col.proveedor ? campo(fila, ix, col.proveedor) : null;
    if (rut) g.ruts.add(rut);
    if (col.total) g.total += numeroCampo(fila, ix, col.total) ?? 0;
  }

  const productos: AgregadoOrden[] = [];
  for (const [kg, g] of grupos) {
    const [producto, organismo] = kg.split("\u0000");
    const v = g.precios.sort((a, b) => a - b);
    productos.push({
      producto,
      organismo,
      lineas: v.length,
      ordenes: g.ordenes.size,
      proveedores: g.ruts.size,
      precioMediana: cuantil(v, 0.5),
      precioP25: cuantil(v, 0.25),
      precioP75: cuantil(v, 0.75),
      preciosAproximados: g.aproximados,
      totalNeto: g.total,
    });
  }

  const dias: DiasOrganismo[] = [];
  for (const [organismo, lista] of diasPorOrganismo) {
    const v = lista.sort((a, b) => a - b);
    dias.push({ organismo, ordenes: v.length, diasMediana: cuantil(v, 0.5), diasP75: cuantil(v, 0.75) });
  }

  return {
    filas,
    lineasCompraAgil,
    ordenes: ordenes.size,
    productos,
    dias,
    ganadas: [...ganadas.values()].map(({ mayor: _mayor, ...g }) => g),
  };
}

const LOTE = 1000;

/** Reemplaza los agregados del mes por los nuevos, en una transacción. */
export async function guardarMesOrdenes(sql: Sql, anio: number, mes: number, r: ResultadoMesOrdenes): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from agregados_ordenes where anio = ${anio} and mes = ${mes}`;
    await tx`delete from dias_ordenes where anio = ${anio} and mes = ${mes}`;
    await tx`delete from compras_ganadas where anio = ${anio} and mes = ${mes}`;
    for (let i = 0; i < r.productos.length; i += LOTE) {
      const filas = r.productos.slice(i, i + LOTE).map((a) => ({
        producto: a.producto,
        organismo: a.organismo,
        anio,
        mes,
        lineas: a.lineas,
        ordenes: a.ordenes,
        proveedores: a.proveedores,
        precio_mediana: a.precioMediana,
        precio_p25: a.precioP25,
        precio_p75: a.precioP75,
        precios_aproximados: a.preciosAproximados,
        total_neto: a.totalNeto,
      }));
      await tx`insert into agregados_ordenes ${tx(filas)}`;
    }
    for (let i = 0; i < r.dias.length; i += LOTE) {
      const filas = r.dias.slice(i, i + LOTE).map((d) => ({
        organismo: d.organismo,
        anio,
        mes,
        ordenes: d.ordenes,
        dias_mediana: d.diasMediana,
        dias_p75: d.diasP75,
      }));
      await tx`insert into dias_ordenes ${tx(filas)}`;
    }
    // Una orden puede aparecer en el CSV de dos meses (se envía en uno y se
    // acepta en otro). El `delete` de arriba es por mes, así que la misma orden
    // podría quedar en los dos; el upsert por clave primaria lo impide y
    // conserva la versión más nueva, igual que en `ofertas`.
    for (let i = 0; i < r.ganadas.length; i += LOTE) {
      const filas = r.ganadas.slice(i, i + LOTE).map((g) => ({
        codigo_orden: g.codigoOrden,
        rut: g.rut,
        anio,
        mes,
        organismo: g.organismo,
        nombre: g.nombre,
        monto: g.monto,
        moneda: g.moneda,
        estado: g.estado,
        producto: g.producto,
        cotizacion: g.cotizacion,
        aproximado: g.aproximado,
        fecha_envio: g.fechaEnvio,
      }));
      await tx`
        insert into compras_ganadas ${tx(filas)}
        on conflict (codigo_orden) do update set
          rut = excluded.rut,
          anio = excluded.anio,
          mes = excluded.mes,
          organismo = excluded.organismo,
          nombre = excluded.nombre,
          monto = excluded.monto,
          moneda = excluded.moneda,
          estado = excluded.estado,
          producto = excluded.producto,
          cotizacion = excluded.cotizacion,
          aproximado = excluded.aproximado,
          fecha_envio = excluded.fecha_envio
        where (excluded.anio, excluded.mes) >= (compras_ganadas.anio, compras_ganadas.mes)
      `;
    }
  });
}

/**
 * Agrega y guarda un mes, y recién entonces lo anota en `archivos_procesados`
 * (si la corrida se cae antes, el mes se reprocesa entero).
 */
export async function procesarMesOrdenes(sql: Sql, tabla: Tabla, anio: number, mes: number, etag?: string | null): Promise<ResultadoMesOrdenes> {
  const r = await agregarMesOrdenes(tabla);
  await guardarMesOrdenes(sql, anio, mes, r);
  await registrarArchivo(sql, { fuente: "ordenes", anio, mes, etag, filas: r.filas, registros: r.ordenes });
  return r;
}

export type FilaAgregadoOrden = AgregadoOrden & { anio: number; mes: number };

/** Precio pagado por un producto en Compra Ágil, del mes más nuevo al más viejo; opcionalmente de un solo organismo. */
export async function agregadosOrdenesDeProducto(sql: Sql, producto: string, organismo?: string): Promise<FilaAgregadoOrden[]> {
  const filas = await sql<Record<string, string | number>[]>`
    select * from agregados_ordenes
    where producto = ${producto} ${organismo ? sql`and organismo = ${organismo}` : sql``}
    order by anio desc, mes desc, organismo
  `;
  return filas.map((f) => ({
    producto: String(f.producto),
    organismo: String(f.organismo),
    anio: Number(f.anio),
    mes: Number(f.mes),
    lineas: Number(f.lineas),
    ordenes: Number(f.ordenes),
    proveedores: Number(f.proveedores),
    precioMediana: Number(f.precio_mediana),
    precioP25: Number(f.precio_p25),
    precioP75: Number(f.precio_p75),
    preciosAproximados: Number(f.precios_aproximados),
    totalNeto: Number(f.total_neto),
  }));
}

/** Días de aceptación de las órdenes de un organismo, del mes más nuevo al más viejo. */
export async function diasDeOrganismo(sql: Sql, organismo: string): Promise<(DiasOrganismo & { anio: number; mes: number })[]> {
  const filas = await sql<Record<string, string | number>[]>`
    select * from dias_ordenes where organismo = ${organismo} order by anio desc, mes desc
  `;
  return filas.map((f) => ({
    organismo: String(f.organismo),
    anio: Number(f.anio),
    mes: Number(f.mes),
    ordenes: Number(f.ordenes),
    diasMediana: Number(f.dias_mediana),
    diasP75: Number(f.dias_p75),
  }));
}
