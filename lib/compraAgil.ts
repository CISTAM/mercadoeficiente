// Cliente de la API v2 de Compra Ágil (https://api2.mercadopublico.cl).
//
// Es una API distinta de la de licitaciones, no una sección de la misma: otra
// URL base, otra forma de autenticar (cabecera `ticket:`, nunca en la URL) y
// otra forma de respuesta. Contrato verificado en vivo el 2026-12-27; donde la
// guía oficial y la API no coinciden, acá manda lo que responde la API y queda
// dicho cuál era la diferencia.
//
// Solo se usa en el servidor: el ticket nunca sale al navegador.

export const API_BASE_CA = process.env.MP_API_BASE_CA || "https://api2.mercadopublico.cl";

/**
 * Estados que la API acepta en `estado`. **`oc_emitida` no está**, aunque la
 * guía lo liste: responde 400 "Valores permitidos: publicada, cerrada,
 * desierta, cancelada, proveedor_seleccionado". Y `proveedor_seleccionado`,
 * aunque se acepta, devuelve 0 resultados siempre, así que en la práctica la
 * orden de compra solo se detecta por `id_orden_compra`.
 */
export const ESTADOS_CA = ["publicada", "cerrada", "desierta", "cancelada", "proveedor_seleccionado"] as const;
export type EstadoCA = (typeof ESTADOS_CA)[number];

/** Mínimo y máximo de `tamano_pagina`. El mínimo no está en la guía: con 3 responde 400. */
export const MIN_POR_PAGINA = 10;
export const MAX_POR_PAGINA = 50;

/**
 * `total_resultados` se topa en 10.000 aunque haya más. Una ventana de tiempo
 * que devuelva esa cifra está truncada y hay que partirla en dos.
 */
export const TOPE_RESULTADOS = 10000;

export type ItemCA = {
  codigo?: string;
  nombre?: string;
  descripcion?: string;
  estado?: { id_estado?: number; codigo?: string; glosa?: string };
  convocatoria?: { estado_convocatoria?: number; descripcion?: string };
  fechas?: {
    fecha_publicacion?: string;
    fecha_cierre?: string;
    fecha_ultimo_cambio?: string;
    fecha_cierre_primer_llamado?: string;
    fecha_cierre_segundo_llamado?: string;
  };
  montos?: { moneda?: string; monto_disponible?: number; monto_disponible_clp?: number };
  presupuesto?: { tipo_presupuesto?: string; presupuesto_estimado?: number; monto_disponible_clp?: number; moneda?: string };
  entrega?: { direccion_entrega?: string; plazo_entrega_dias?: number };
  institucion?: {
    organismo_comprador?: string;
    rut?: string;
    unidad_compra?: string;
    region?: number;
    nombre_region?: string;
  };
  resumen?: { total_ofertas_recibidas?: number; multa_sancion?: number; total_demandas?: number };
  productos_solicitados?: ProductoCA[];
  /** Documentado, pero llega vacío incluso en compras cerradas con 11 ofertas. */
  proveedores_cotizando?: unknown[];
  /** En la raíz del detalle, no en `orden_compra.id_orden_compra` como dice la guía. */
  id_orden_compra?: string | number | null;
};

export type ProductoCA = {
  codigo_producto?: number | string;
  nombre?: string;
  descripcion?: string;
  cantidad?: number;
  unidad_medida?: string;
};

export type RespuestaCA = {
  success?: string;
  trace?: unknown;
  payload?: {
    items?: ItemCA[];
    paginacion?: { total_paginas?: number; numero_pagina?: number; tamano_pagina?: number; total_resultados?: number };
  } | null;
  errors?: { codigo?: string; mensaje?: string; detalle?: string }[] | null;
};

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class ErrorCompraAgil extends Error {
  readonly status: number;
  constructor(mensaje: string, status: number) {
    super(mensaje);
    this.status = status;
  }
}

/** El mensaje del error de la API, sin arrastrar la URL (lleva el ticket). */
function mensajeDeError(datos: RespuestaCA | null, status: number): string {
  const e = datos?.errors?.[0];
  const detalle = [e?.mensaje, e?.detalle].filter(Boolean).join(" ");
  return detalle ? `Compra Ágil respondió ${status}: ${detalle}` : `Compra Ágil respondió ${status}`;
}

async function pedir(ruta: string, opciones: { ticket: string; fetch?: Fetch; init?: RequestInit }): Promise<RespuestaCA> {
  const f = opciones.fetch ?? fetch;
  // El ticket va en la cabecera. En la URL no autentica: responde 401.
  const respuesta = await f(`${API_BASE_CA}${ruta}`, {
    ...opciones.init,
    headers: { ...opciones.init?.headers, ticket: opciones.ticket, accept: "application/json" },
  });
  const datos = (await respuesta.json().catch(() => null)) as RespuestaCA | null;
  if (!respuesta.ok) throw new ErrorCompraAgil(mensajeDeError(datos, respuesta.status), respuesta.status);
  if (!datos || datos.success !== "OK") throw new ErrorCompraAgil(mensajeDeError(datos, 502), 502);
  return datos;
}

export type FiltrosListado = {
  estado?: EstadoCA;
  region?: number;
  porPagina?: number;
  pagina?: number;
  /** ISO-8601. Excluyente con `ttlCambioMs`. */
  cambioDesde?: string;
  cambioHasta?: string;
  ttlCambioMs?: number;
};

export type Pagina = { items: ItemCA[]; totalPaginas: number; totalResultados: number; truncado: boolean };

/** Una página del listado. */
export async function listar(filtros: FiltrosListado, opciones: { ticket: string; fetch?: Fetch; init?: RequestInit }): Promise<Pagina> {
  const q = new URLSearchParams();
  // El tamaño se acota acá: pedir 3 es un 400 y gastar una consulta en un 400
  // es gastarla en nada.
  const porPagina = Math.min(MAX_POR_PAGINA, Math.max(MIN_POR_PAGINA, filtros.porPagina ?? MAX_POR_PAGINA));
  q.set("tamano_pagina", String(porPagina));
  q.set("numero_pagina", String(Math.max(1, filtros.pagina ?? 1)));
  if (filtros.estado) q.set("estado", filtros.estado);
  if (filtros.region) q.set("region", String(filtros.region));
  // `cambio_desde` y `ttl_cambio_ms` son excluyentes entre sí.
  if (filtros.cambioDesde) {
    q.set("cambio_desde", filtros.cambioDesde);
    if (filtros.cambioHasta) q.set("cambio_hasta", filtros.cambioHasta);
  } else if (filtros.ttlCambioMs) {
    q.set("ttl_cambio_ms", String(filtros.ttlCambioMs));
  }
  const datos = await pedir(`/v2/compra-agil?${q}`, opciones);
  const p = datos.payload?.paginacion ?? {};
  const total = p.total_resultados ?? 0;
  return {
    items: datos.payload?.items ?? [],
    totalPaginas: p.total_paginas ?? 0,
    totalResultados: total,
    truncado: total >= TOPE_RESULTADOS,
  };
}

/** El detalle de una compra ágil: lo mismo del listado más productos y descripción. */
export async function detallar(codigo: string, opciones: { ticket: string; fetch?: Fetch; init?: RequestInit }): Promise<ItemCA | null> {
  const datos = await pedir(`/v2/compra-agil/${encodeURIComponent(codigo)}`, opciones);
  const p = datos.payload as ItemCA | undefined | null;
  return p && p.codigo ? p : null;
}

// ─── Fechas ────────────────────────────────────────────────────────────────

/**
 * Fecha de Compra Ágil a `Date`. **Van en UTC, al revés que la API v1**, que
 * manda las suyas en hora de Chile sin zona y por eso `fechaMercadoPublico()`
 * las corre. Acá hacerlo las correría tres horas en el sentido contrario, y un
 * cierre "mañana a las 09:00" pasaría a ser "hoy a las 06:00".
 *
 * Cómo se comprobó, el 2026-12-27, porque de la respuesta sola no se deduce:
 * `ttl_cambio_ms` lo calcula el servidor contra su propio reloj, así que sirve
 * de testigo. A las 20:16 UTC (17:16 en Chile), con la compra más nueva marcada
 * `2026-12-27T16:45:00.747Z`, pedir las 3 últimas horas devolvió **0** y pedir
 * las 6 la devolvió. Si esa marca fuera hora de Chile, con 3 horas habría
 * entrado (17:16 − 3 = 14:16 < 16:45). En UTC no entra (20:16 − 3 = 17:16 >
 * 16:45), que es lo que pasó.
 *
 * Las fechas sin zona ("2026-12-27 16:42") son el mismo reloj que las que traen
 * `Z`: en 49 de 50 compras `fecha_cierre` y `fecha_cierre_primer_llamado` dan
 * la misma hora, y la que no, estaba en segundo llamado y su `fecha_cierre`
 * coincidía con `fecha_cierre_segundo_llamado`. O sea, la `Z` es decorativa y
 * nadie convierte nada: todas valen lo mismo.
 */
export function fechaCompraAgil(valor: unknown): Date | null {
  if (typeof valor !== "string") return null;
  const texto = valor.trim();
  if (!texto) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3})\d*)?)?/.exec(texto);
  if (!m) return null;
  const [, a, mes, dia, h = "0", min = "0", s = "0", ms = "0"] = m;
  if (Number(a) < 1900) return null;
  const d = new Date(Date.UTC(Number(a), Number(mes) - 1, Number(dia), Number(h), Number(min), Number(s), Number(ms.padEnd(3, "0"))));
  return isNaN(d.getTime()) ? null : d;
}

// ─── Filas para la base de datos ───────────────────────────────────────────

export type FilaCompraAgil = {
  codigo: string;
  nombre: string;
  id_estado: number | null;
  estado: string | null;
  descripcion: string | null;
  organismo_nombre: string | null;
  organismo_rut: string | null;
  unidad_compra: string | null;
  region_codigo: number | null;
  region: string | null;
  monto_disponible: number | null;
  moneda: string | null;
  llamado: number | null;
  total_ofertas: number | null;
  plazo_entrega_dias: number | null;
  direccion_entrega: string | null;
  id_orden_compra: string | null;
  fecha_publicacion: Date | null;
  fecha_cierre: Date | null;
  fecha_ultimo_cambio: Date | null;
};

export type FilaProductoCA = {
  correlativo: number;
  codigo_producto: string | null;
  nombre_producto: string | null;
  descripcion: string | null;
  cantidad: number | null;
  unidad: string | null;
};

const texto = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};
const numero = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const entero = (v: unknown): number | null => {
  const n = numero(v);
  return n === null ? null : Math.trunc(n);
};

/**
 * La fila de la base a partir de un elemento del listado o del detalle. El
 * listado y el detalle traen los mismos campos de cabecera, así que una sola
 * función sirve para los dos; lo que el listado no trae queda en `null` y el
 * detalle lo rellena después.
 */
export function filaCompraAgil(i: ItemCA): FilaCompraAgil | null {
  const codigo = texto(i.codigo);
  if (!codigo) return null;
  const inst = i.institucion ?? {};
  const f = i.fechas ?? {};
  return {
    codigo,
    nombre: texto(i.nombre) ?? codigo,
    id_estado: entero(i.estado?.id_estado),
    estado: texto(i.estado?.codigo),
    descripcion: texto(i.descripcion),
    organismo_nombre: texto(inst.organismo_comprador),
    organismo_rut: texto(inst.rut),
    unidad_compra: texto(inst.unidad_compra),
    region_codigo: entero(inst.region),
    region: texto(inst.nombre_region),
    // El monto en pesos es el que sirve para comparar; si no viene, el otro.
    monto_disponible: numero(i.montos?.monto_disponible_clp ?? i.montos?.monto_disponible ?? i.presupuesto?.monto_disponible_clp),
    moneda: texto(i.montos?.moneda ?? i.presupuesto?.moneda),
    llamado: entero(i.convocatoria?.estado_convocatoria),
    total_ofertas: entero(i.resumen?.total_ofertas_recibidas),
    plazo_entrega_dias: entero(i.entrega?.plazo_entrega_dias),
    direccion_entrega: texto(i.entrega?.direccion_entrega),
    id_orden_compra: texto(i.id_orden_compra),
    fecha_publicacion: fechaCompraAgil(f.fecha_publicacion),
    // `fecha_cierre` es la del llamado vigente: en segundo llamado trae la del
    // segundo, no la del primero.
    fecha_cierre: fechaCompraAgil(f.fecha_cierre),
    fecha_ultimo_cambio: fechaCompraAgil(f.fecha_ultimo_cambio),
  };
}

/** Los productos pedidos, con su UNSPSC, que es lo que el calce necesita. */
export function productosDeCompraAgil(i: ItemCA): FilaProductoCA[] {
  return (i.productos_solicitados ?? []).map((p, indice) => ({
    correlativo: indice + 1,
    codigo_producto: texto(p.codigo_producto),
    nombre_producto: texto(p.nombre),
    descripcion: texto(p.descripcion),
    cantidad: numero(p.cantidad),
    unidad: texto(p.unidad_medida),
  }));
}

// ─── Lectura de la base ────────────────────────────────────────────────────

/**
 * Una compra ágil guardada, con sus productos. Devuelve `null` si no está.
 *
 * Hacía falta para el panel de la extensión: `obtenerFicha` consulta la API de
 * LICITACIONES, y una compra ágil no es una licitación, así que un código
 * `-COT` devolvía 502 "No se pudo consultar Mercado Público". El dato ya estaba
 * guardado por la ingesta; lo que no había era por dónde leerlo.
 *
 * Las dos consultas van una tras otra, nunca con `Promise.all`: ver `db()`.
 */
export async function obtenerCompraAgil(
  sql: import("./db.ts").Sql,
  codigo: string,
): Promise<{ compra: FilaCompraAgil; productos: FilaProductoCA[] } | null> {
  const [compra] = await sql<FilaCompraAgil[]>`
    select codigo, nombre, id_estado, estado, descripcion, organismo_nombre, organismo_rut,
           unidad_compra, region_codigo, region, monto_disponible, moneda, llamado,
           total_ofertas, plazo_entrega_dias, direccion_entrega, id_orden_compra,
           fecha_publicacion, fecha_cierre, fecha_ultimo_cambio
    from compras_agiles where codigo = ${codigo}`;
  if (!compra) return null;
  const productos = await sql<FilaProductoCA[]>`
    select correlativo, codigo_producto, nombre_producto, descripcion, cantidad, unidad
    from compras_agiles_productos where codigo_compra = ${codigo} order by correlativo`;
  // Postgres devuelve `numeric` como STRING, no como número: sin esto el tipo
  // promete `number | null` y entrega "6000000", que se cuela hasta el JSON del
  // panel. Verificado en el endpoint antes de arreglarlo.
  return {
    compra: { ...compra, monto_disponible: numero(compra.monto_disponible) },
    productos: productos.map((p) => ({ ...p, cantidad: numero(p.cantidad) })),
  };
}
