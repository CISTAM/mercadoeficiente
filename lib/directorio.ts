// Directorio de organismos compradores y rubros (segmentos UNSPSC).
//
// Son páginas indexables que agrupan licitaciones: entran por búsquedas del
// tipo "licitaciones Municipalidad de X" o "licitaciones de construcción" y
// llevan al buscador ya filtrado. Todo sale de lo que ya guarda la ingesta.
import type { Sql } from "./db.ts";

// "Abierta a ofertas" = sigue publicada (estado 5) y aún no cierra.

export type ItemDirectorio = {
  codigo: string;
  nombre: string;
  total: number;
  abiertas: number;
};

export type FichaOrganismo = ItemDirectorio & {
  region: string | null;
  comuna: string | null;
  monto_total: string | null;
  ultima_publicacion: Date | null;
};

export type FichaRubro = ItemDirectorio & {
  /** Nombres de categoría más usados dentro del segmento. */
  categorias: string[];
};

/** Organismos con licitaciones, del que más publica al que menos. */
export async function listarOrganismos(sql: Sql, limite = 500): Promise<ItemDirectorio[]> {
  return sql<ItemDirectorio[]>`
    select organismo_codigo as codigo,
           mode() within group (order by organismo_nombre) as nombre,
           count(*)::int as total,
           count(*) filter (where codigo_estado = 5 and (fecha_cierre is null or fecha_cierre > now()))::int as abiertas
    from licitaciones
    where organismo_codigo is not null and organismo_nombre is not null
    group by organismo_codigo
    order by abiertas desc, total desc, nombre
    limit ${limite}`;
}

export async function obtenerOrganismo(sql: Sql, codigo: string): Promise<FichaOrganismo | null> {
  const [fila] = await sql<FichaOrganismo[]>`
    select organismo_codigo as codigo,
           mode() within group (order by organismo_nombre) as nombre,
           mode() within group (order by region) as region,
           mode() within group (order by comuna) as comuna,
           count(*)::int as total,
           count(*) filter (where codigo_estado = 5 and (fecha_cierre is null or fecha_cierre > now()))::int as abiertas,
           sum(monto_estimado)::text as monto_total,
           max(fecha_publicacion) as ultima_publicacion
    from licitaciones
    where organismo_codigo = ${codigo} and organismo_nombre is not null
    group by organismo_codigo`;
  return fila ?? null;
}

/** Rubros (segmento UNSPSC) con licitaciones, por nombre. */
export async function listarRubros(sql: Sql): Promise<ItemDirectorio[]> {
  return sql<ItemDirectorio[]>`
    select left(i.codigo_producto, 2) as codigo,
           mode() within group (order by trim(split_part(i.categoria, '/', 1))) as nombre,
           count(distinct i.codigo_licitacion)::int as total,
           count(distinct i.codigo_licitacion) filter (where l.codigo_estado = 5 and (l.fecha_cierre is null or l.fecha_cierre > now()))::int as abiertas
    from items i
    join licitaciones l on l.codigo = i.codigo_licitacion
    where i.codigo_producto ~ '^[0-9]{2}' and i.categoria is not null
    group by 1
    order by nombre`;
}

export async function obtenerRubro(sql: Sql, codigo: string): Promise<FichaRubro | null> {
  const [fila] = await sql<FichaRubro[]>`
    select left(i.codigo_producto, 2) as codigo,
           mode() within group (order by trim(split_part(i.categoria, '/', 1))) as nombre,
           count(distinct i.codigo_licitacion)::int as total,
           count(distinct i.codigo_licitacion) filter (where l.codigo_estado = 5 and (l.fecha_cierre is null or l.fecha_cierre > now()))::int as abiertas,
           (array_agg(distinct nullif(trim(split_part(i.categoria, '/', 2)), '')))[1:12] as categorias
    from items i
    join licitaciones l on l.codigo = i.codigo_licitacion
    where left(i.codigo_producto, 2) = ${codigo} and i.categoria is not null
    group by 1`;
  if (!fila) return null;
  return { ...fila, categorias: (fila.categorias ?? []).filter((c): c is string => Boolean(c)) };
}

/** Códigos de organismo y de rubro para el sitemap. */
export async function codigosDirectorio(sql: Sql): Promise<{ organismos: string[]; rubros: string[] }> {
  // Una tras otra, nunca con Promise.all: ver `db()` en lib/db.ts.
  const organismos = await sql<{ codigo: string }[]>`
    select distinct organismo_codigo as codigo from licitaciones
    where organismo_codigo is not null and organismo_nombre is not null`;
  const rubros = await sql<{ codigo: string }[]>`
    select distinct left(codigo_producto, 2) as codigo from items
    where codigo_producto ~ '^[0-9]{2}' and categoria is not null`;
  return { organismos: organismos.map((o) => o.codigo), rubros: rubros.map((r) => r.codigo) };
}

/**
 * Nombre de varios organismos de una vez, en UNA consulta.
 *
 * El historial de un proveedor trae hasta 100 licitaciones de decenas de
 * organismos distintos, y `obtenerOrganismo` consulta de a uno. Resolverlos en
 * serie serían decenas de viajes a la base (en paralelo no es opción: el pooler
 * en modo transacción deja colgadas las consultas que comparten conexión, ver
 * `db()`), así que van todos en un `in`.
 *
 * Un código sin nombre simplemente no aparece en el mapa: la interfaz muestra
 * el código pelado, que sigue siendo un enlace útil a `/organismo/[codigo]`.
 *
 * Busca en `organismos` (el histórico del CSV, ~1.100 organismos) y completa
 * con `licitaciones` (lo que trae la API, solo las vigentes). Las dos hacen
 * falta: la primera cubre el histórico de las ofertas, la segunda alcanza a un
 * organismo que publicó recién y cuyo mes todavía no se procesa.
 */
export async function nombresDeOrganismos(sql: Sql, codigos: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(codigos.filter((c) => c))];
  // `in ${sql([])}` es un error de sintaxis en Postgres, no una lista vacía.
  if (unicos.length === 0) return new Map();
  const filas = await sql<{ codigo: string; nombre: string }[]>`
    select codigo, nombre from organismos where codigo in ${sql(unicos)}
    union all
    select organismo_codigo as codigo, mode() within group (order by organismo_nombre) as nombre
    from licitaciones
    where organismo_codigo in ${sql(unicos)} and organismo_nombre is not null
      and organismo_codigo not in (select codigo from organismos)
    group by organismo_codigo`;
  return new Map(filas.map((f) => [f.codigo, f.nombre]));
}
