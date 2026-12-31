// Datos de la página pública /producto/[unspsc] (Fase 6, paso 8): cuánto se
// paga por un producto en las licitaciones, desde los agregados de Datos Abiertos.
//
// Regla del PLAN: cada número se muestra con su n y nunca con menos de 5
// observaciones. Las medianas y cuartiles no se pueden combinar entre grupos
// sin las filas (la mediana de medianas no es la mediana), así que la página
// muestra cada grupo (mes x organismo) con su propio n y no inventa un total.
import { agregadosDeProducto, type FilaAgregado } from "./agregadosLicitaciones.ts";
import type { Sql } from "./db.ts";
import { nombresDeOrganismos } from "./directorio.ts";

export const MINIMO_OBSERVACIONES = 5;
export const PATRON_PRODUCTO = /^\d{8}$/;

export type FilaProducto = FilaAgregado & { organismoNombre: string | null };

export type FichaProducto = {
  codigo: string;
  nombre: string | null;
  /** Grupos con al menos `MINIMO_OBSERVACIONES` ofertas, del mes más nuevo al más viejo. */
  filas: FilaProducto[];
  /** Grupos que se ocultaron por tener menos observaciones que el mínimo. */
  ocultos: number;
};

/** Separa los grupos que se pueden mostrar de los que tienen muy pocas observaciones. */
export function separarPorMinimo<T extends { ofertas: number }>(filas: T[]): { visibles: T[]; ocultos: number } {
  const visibles = filas.filter((f) => f.ofertas >= MINIMO_OBSERVACIONES);
  return { visibles, ocultos: filas.length - visibles.length };
}

/** `null` si el producto no tiene ningún grupo publicable (la página responde 404). */
export async function obtenerProducto(sql: Sql, codigo: string, limite = 100): Promise<FichaProducto | null> {
  if (!PATRON_PRODUCTO.test(codigo)) return null;
  const { visibles, ocultos } = separarPorMinimo(await agregadosDeProducto(sql, codigo));
  if (visibles.length === 0) return null;
  const filas = visibles.slice(0, limite);
  const codigos = [...new Set(filas.map((f) => f.organismo))];
  // `nombresDeOrganismos` y no una consulta a `licitaciones`: los agregados son
  // del histórico del CSV, así que sus organismos están en la tabla
  // `organismos` (~1.100) y casi nunca en `licitaciones`, que solo tiene lo
  // vigente de la API. Buscando solo ahí la página mostraba "Organismo 1667479".
  const porCodigo = await nombresDeOrganismos(sql, codigos);
  const [p] = await sql<{ nombre: string | null }[]>`
    select mode() within group (order by nombre_producto) as nombre
    from items where codigo_producto = ${codigo} and nombre_producto is not null`;
  return {
    codigo,
    nombre: p?.nombre ?? null,
    filas: filas.map((f) => ({ ...f, organismoNombre: porCodigo.get(f.organismo) ?? null })),
    ocultos,
  };
}

/**
 * Productos con al menos un grupo publicable **y con nombre**, para el sitemap.
 *
 * El nombre sale de `items`, que llena la ingesta por API. Sin él la página se
 * titula "Producto UNSPSC 30201903" y es una plantilla más entre miles: ofrecer
 * 5.000 así es justo lo que un buscador llama contenido de poco valor. Las
 * páginas siguen existiendo y respondiendo; `generateMetadata` les pone
 * `noindex` mientras no tengan nombre. En cuanto `items` traiga el nombre,
 * entran solas al sitemap sin tocar código.
 */
export async function codigosProductos(sql: Sql, limite = 5000): Promise<string[]> {
  const filas = await sql<{ producto: string }[]>`
    select a.producto from agregados_licitaciones a
    where exists (
      select 1 from items i
      where i.codigo_producto = a.producto and i.nombre_producto is not null
    )
    group by a.producto having max(a.ofertas) >= ${MINIMO_OBSERVACIONES}
    order by sum(a.ofertas) desc limit ${limite}`;
  return filas.map((f) => f.producto);
}
