// Datos del panel que la extensión pinta dentro de Mercado Público (Fase 6,
// paso 6). Salen de la misma ficha que /licitacion/[codigo], así que los
// números coinciden con los de la página. Es solo lectura y todo es público.
import { agregadosDeProducto } from "./agregadosLicitaciones.ts";
import { comoCompra, ganaElMasBaratoEnElMercado, rangoDeAdjudicacion, type ComoCompra, type RangoAdjudicacion } from "./competencia.ts";
import type { Sql } from "./db.ts";
import { fechaMercadoPublico } from "./fechas.ts";
import type { Ficha, FuenteFicha } from "./ficha.ts";
import { estadoTexto } from "./mercadoPublico.ts";
import { desglosarIva } from "./montos.ts";
import type { FilaCompraAgil, FilaProductoCA } from "./compraAgil.ts";
import { MINIMO_OBSERVACIONES, PATRON_PRODUCTO, separarPorMinimo } from "./producto.ts";

/** Precio ofertado de un producto en licitaciones: un solo grupo (mes x organismo), con su n. */
export type PrecioProducto = {
  producto: string;
  /** Mes del grupo, `AAAA-MM`. */
  mes: string;
  /** `true` si el grupo es del mismo organismo que la licitación; `false` si es de otro. */
  mismoOrganismo: boolean;
  mediana: number;
  p25: number;
  p75: number;
  ofertas: number;
  proveedores: number;
  /** Enlace a /producto/[unspsc] con todos los grupos. */
  url: string;
};

export type Panel = {
  codigo: string;
  nombre: string | null;
  estado: string | null;
  organismo: string | null;
  moneda: string;
  montoTotal: number | null;
  montoNeto: number | null;
  /** ISO en UTC, o null si la fecha viene vacía o de relleno. */
  cierre: string | null;
  items: { producto: string | null; cantidad: number | null; unidad: string | null; adjudicadoA: string | null }[];
  /** Precios de los productos de la licitación; vacío si no hay base o ningún grupo llega al mínimo de ofertas. */
  precios: PrecioProducto[];
  /** Ver `FuenteFicha`: con "base-parcial" faltan campos del detalle. */
  fuente: FuenteFicha;
  actualizado: string | null;
  /** Enlace a la ficha completa en el sitio. */
  url: string;
  /** `true` si es una compra ágil y no una licitación: la extensión lo rotula distinto. */
  compraAgil?: boolean;
  /** Ofertas recibidas, que solo publica Compra Ágil. */
  ofertas?: number | null;
  /** A qué precio se adjudica y cómo compra el organismo; ausente si no hay datos. */
  competencia?: Competencia;
};

/**
 * Lo que la extensión muestra bajo "¿A qué precio se gana?" y "¿Cómo compra
 * este organismo?", que es lo mismo que la ficha del sitio.
 */
export type Competencia = {
  rango: RangoAdjudicacion | null;
  organismo: ComoCompra | null;
  /** "Gana la más barata" en todo el mercado, para que el del organismo se pueda leer. */
  mercado: number | null;
};

/**
 * Las tres consultas del bloque de competencia, para el panel.
 *
 * Una tras otra, nunca con `Promise.all`: ver `db()`. Devuelve `null` si no
 * hay nada que mostrar, para que el panel no pinte un bloque vacío.
 */
export async function competenciaDePanel(
  sql: Sql,
  producto: string | null,
  organismo: string | null,
  presupuesto: number | null,
): Promise<Competencia | null> {
  const rango = producto ? await rangoDeAdjudicacion(sql, producto, presupuesto) : null;
  const org = organismo ? await comoCompra(sql, organismo) : null;
  if (!rango && !org) return null;
  const mercado = org ? await ganaElMasBaratoEnElMercado(sql) : null;
  return { rango, organismo: org, mercado };
}

const MAX_ITEMS = 20;

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function numero(v: unknown): number | null {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n) ? n : null;
}

const MAX_PRECIOS = 5;

/**
 * Precio ofertado por producto, desde `agregados_licitaciones`. Por cada
 * producto toma UN grupo, sin sumar ni promediar medianas (no se puede): el
 * más reciente del mismo organismo con al menos MINIMO_OBSERVACIONES ofertas
 * y, si no hay, el más reciente de cualquier organismo (`mismoOrganismo` lo
 * dice). Un producto sin ningún grupo publicable no aparece.
 */
export async function preciosDePanel(sql: Sql, ficha: Ficha, origen: string): Promise<PrecioProducto[]> {
  const organismo = ficha.detalle.Comprador?.CodigoOrganismo;
  const codigos = [
    ...new Set((ficha.detalle.Items?.Listado ?? []).map((i) => String(i.CodigoProducto ?? "").trim()).filter((c) => PATRON_PRODUCTO.test(c))),
  ].slice(0, MAX_PRECIOS);
  const salida: PrecioProducto[] = [];
  for (const producto of codigos) {
    const { visibles } = separarPorMinimo(await agregadosDeProducto(sql, producto)); // del mes más nuevo al más viejo
    const propio = organismo ? visibles.find((f) => f.organismo === String(organismo)) : undefined;
    const g = propio ?? visibles[0];
    if (!g) continue;
    salida.push({
      producto,
      mes: `${g.anio}-${String(g.mes).padStart(2, "0")}`,
      mismoOrganismo: Boolean(propio),
      mediana: g.precioMediana,
      p25: g.precioP25,
      p75: g.precioP75,
      ofertas: g.ofertas,
      proveedores: g.proveedores,
      url: `${origen}/producto/${producto}`,
    });
  }
  return salida;
}

export function armarPanel(codigo: string, ficha: Ficha, origen: string, precios: PrecioProducto[] = []): Panel {
  const d = ficha.detalle;
  const moneda = d.Moneda ?? "CLP";
  const { total, neto } = desglosarIva(d.MontoEstimado);
  const items = (d.Items?.Listado ?? []).slice(0, MAX_ITEMS).map((i) => ({
    producto: texto(i.NombreProducto),
    cantidad: numero(i.Cantidad),
    unidad: texto(i.UnidadMedida),
    adjudicadoA: texto(i.Adjudicacion?.NombreProveedor),
  }));
  return {
    codigo,
    nombre: texto(d.Nombre),
    estado: estadoTexto(d.CodigoEstado, d.Estado),
    organismo: texto(d.Comprador?.NombreOrganismo),
    moneda,
    montoTotal: total || null,
    montoNeto: total && moneda === "CLP" ? neto : null,
    cierre: fechaMercadoPublico(d.Fechas?.FechaCierre)?.toISOString() ?? null,
    items,
    precios,
    fuente: ficha.fuente,
    actualizado: ficha.actualizado?.toISOString() ?? null,
    url: `${origen}/licitacion/${encodeURIComponent(codigo)}`,
  };
}

// ─── Compra Ágil ───────────────────────────────────────────────────────────

/**
 * Códigos de compra ágil: terminan en `-COT` más el año (`3596-302-COT26`).
 *
 * Hace falta distinguirlos porque son OTRA API y otra tabla: `obtenerFicha`
 * consulta la de licitaciones, que no sabe nada de estos códigos y devolvía un
 * 502 para todos ellos. Verificado contra producción antes de escribir esto:
 * `2407-799-COT26` y `3596-302-COT26` daban 502, y las dos están guardadas.
 */
export const PATRON_COMPRA_AGIL = /^\d{1,7}-\d{1,5}-COT\d{2}$/i;

/**
 * El mismo `Panel` pero armado desde una compra ágil guardada.
 *
 * Diferencias con una licitación, que la extensión necesita mostrar tal cual:
 * el monto es el DISPONIBLE que publica el organismo (un tope, no un estimado),
 * no se desglosa IVA porque la fuente no dice si lo incluye, y `total_ofertas`
 * es un dato que las licitaciones no tienen hasta que cierran.
 *
 * `fuente` va como "base" porque eso es: lo guardado por la ingesta. Nunca
 * "api", porque esta función no consulta nada.
 */
export function panelDeCompraAgil(
  compra: FilaCompraAgil,
  productos: FilaProductoCA[],
  origen: string,
): Panel {
  return {
    codigo: compra.codigo,
    nombre: texto(compra.nombre),
    estado: texto(compra.estado),
    organismo: texto(compra.organismo_nombre),
    moneda: texto(compra.moneda) ?? "CLP",
    montoTotal: compra.monto_disponible,
    // Sin desglose de IVA: la fuente no declara si el monto disponible lo
    // incluye, y partirlo por 1,19 sería inventar la mitad del dato.
    montoNeto: null,
    cierre: compra.fecha_cierre?.toISOString() ?? null,
    items: productos.slice(0, MAX_ITEMS).map((p) => ({
      producto: texto(p.nombre_producto),
      cantidad: p.cantidad,
      unidad: texto(p.unidad),
      // Una compra ágil no publica a quién se le adjudicó cada producto.
      adjudicadoA: null,
    })),
    precios: [],
    fuente: "base",
    actualizado: compra.fecha_ultimo_cambio?.toISOString() ?? null,
    url: `${origen}/?ca=${encodeURIComponent(compra.codigo)}`,
    compraAgil: true,
    ofertas: compra.total_ofertas,
  };
}
