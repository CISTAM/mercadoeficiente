// Cómo se gana una compra: a qué precio se adjudica, contra cuántos se compite
// y cómo compra ese organismo (Fase 7, paso 8). Es el equivalente a "¿A qué
// precio se gana?" y "¿Cómo compra este organismo?" de oferente.cl.
//
// Todo sale de `ofertas` (migraciones 007 y 008). Las consultas van UNA TRAS
// OTRA y nunca con `Promise.all`: el pooler en modo transacción deja colgadas
// sin error las que comparten conexión (ver `db()`).
import type { Sql } from "./db.ts";

/**
 * Meses que deben haber pasado para que un mes cuente como cerrado.
 *
 * No es una preferencia: medido en producción, la fracción de grupos sin nada
 * adjudicado sube parejo hacia el presente —21,4 % en 2026-04, 23,8 % en
 * 2026-06, 28,2 % en 2026-09, 49,7 % en 2026-11 y 75,4 % en 2026-12—, porque
 * "sin adjudicar" en un mes reciente significa casi siempre "todavía no se
 * adjudica". Sin este filtro, "este organismo deja desierto el 75 %" sería
 * falso. Con él, el número se estabiliza entre 21 % y 28 %, que es el mismo
 * vecindario que publica oferente.cl.
 */
export const MESES_MADUROS = 3;

/** El mes más nuevo que puede entrar en una estadística de resultados. */
export function mesLimite(hoy = new Date()): { anio: number; mes: number } {
  const d = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - MESES_MADUROS, 1));
  return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
}

/**
 * Monto adjudicado por sobre el cual la cifra se descarta por absurda.
 *
 * Medido: 6 grupos de 117.541 traen montos que suman más que el PIB mundial
 * (el peor, 6,889e15, es exactamente 83.000.000², como si la cantidad de la
 * línea se hubiera llenado con el precio). Sacando solo esos, septiembre de
 * 2026 da $480.382.315.964, que reproduce la cifra medida a mano sobre el CSV.
 * Un corte más agresivo —descartar lo que supere 100 veces su presupuesto—
 * saca 105 grupos y baja el total un 30 %, o sea corta datos buenos.
 */
export const TOPE_ADJUDICADO = 1e12;

/** Bajo esto no se publica una estadística: son anécdotas, no tendencias. */
export const MINIMO_LICITACIONES = 5;

export type RangoAdjudicacion = {
  producto: string;
  /** Licitaciones adjudicadas, con presupuesto declarado, que respaldan el rango. */
  n: number;
  /** Razón adjudicado/presupuesto en esas licitaciones. */
  p25: number;
  mediana: number;
  p75: number;
  /** La razón aplicada al presupuesto de esta compra, en pesos. */
  desde: number | null;
  tipico: number | null;
  hasta: number | null;
  /**
   * `true` cuando el cuartil alto más que duplica al bajo. Medido en una
   * licitación real del Ejército: 20 licitaciones del mismo producto dieron un
   * rango de 22 % a 80 % del presupuesto, casi cuatro veces de ancho. El rango
   * sigue siendo el que es —estrecharlo a la fuerza sería inventar— pero un
   * número así no sirve para decidir un precio y la pantalla tiene que decirlo.
   */
  disperso: boolean;
};

/**
 * A cuánto se adjudica este producto, como fracción del presupuesto.
 *
 * Se usa `adjudicado` y no `monto` porque son cosas distintas: `monto` es la
 * suma de los PRECIOS UNITARIOS que ofertó (el CSV no trae la cantidad), así
 * que dividirlo por el presupuesto no da una fracción de nada. `adjudicado`
 * viene de `MontoLineaAdjudica`, que sí es el total de la línea, y sumado
 * entre los oferentes de una licitación da lo que se adjudicó de ese mismo
 * presupuesto.
 *
 * `presupuesto` es nulo mientras no se reprocesen los meses con "forzar"; en
 * ese caso `n` es 0 y no se devuelve rango, que es lo correcto: sin dato no
 * hay estimación.
 */
export async function rangoDeAdjudicacion(
  sql: Sql,
  producto: string,
  presupuesto: number | null,
  hoy = new Date(),
): Promise<RangoAdjudicacion | null> {
  const { anio, mes } = mesLimite(hoy);
  const filas = await sql<{ n: number; p25: string; mediana: string; p75: string }[]>`
    with por_licitacion as (
      select codigo_licitacion,
             sum(adjudicado) as adjudicado,
             max(presupuesto) as presupuesto
      from ofertas
      where producto = ${producto}
        and presupuesto > 0
        and (anio, mes) <= (${anio}, ${mes})
      group by codigo_licitacion
      having sum(adjudicado) > 0 and sum(adjudicado) <= ${TOPE_ADJUDICADO}
    )
    select count(*)::int as n,
           percentile_cont(0.25) within group (order by adjudicado / presupuesto) as p25,
           percentile_cont(0.50) within group (order by adjudicado / presupuesto) as mediana,
           percentile_cont(0.75) within group (order by adjudicado / presupuesto) as p75
    from por_licitacion`;
  const f = filas[0];
  // Menos de este mínimo no es una estadística, es una anécdota: con dos o tres
  // licitaciones el p25 y el p75 son dos puntos sueltos.
  if (!f || f.n < MINIMO_LICITACIONES) return null;
  const p25 = Number(f.p25);
  const mediana = Number(f.mediana);
  const p75 = Number(f.p75);
  return {
    producto,
    n: f.n,
    p25,
    mediana,
    p75,
    disperso: p25 > 0 && p75 / p25 > 2,
    desde: presupuesto === null ? null : Math.round(presupuesto * p25),
    tipico: presupuesto === null ? null : Math.round(presupuesto * mediana),
    hasta: presupuesto === null ? null : Math.round(presupuesto * p75),
  };
}

export type ComoCompra = {
  organismo: string;
  /** Licitaciones del organismo en meses ya cerrados. */
  licitaciones: number;
  /** De las que tuvieron 2+ ofertas comparables: fracción en que ganó la más barata. */
  ganaElMasBarato: number | null;
  /** Licitaciones que respaldan esa fracción. */
  conCompetencia: number;
  /** Mediana de adjudicado/presupuesto, o null si no hay presupuestos. */
  pagaElPresupuesto: number | null;
  /** Fracción de licitaciones sin nada adjudicado, solo en meses cerrados. */
  sinAdjudicar: number | null;
  /** Promedio de oferentes por licitación. */
  oferentesTipicos: number | null;
};

/**
 * Cómo compra un organismo, solo con meses cerrados (ver `MESES_MADUROS`).
 *
 * "Ganó la más barata" se mide **entre ofertas con el mismo número de líneas
 * que la ganadora**: `monto` es la suma de precios unitarios, así que quien
 * ofertó a 3 de 5 líneas suma menos sin ser más barato, y sin esa condición el
 * número diría que el organismo ignora el precio cuando solo está comparando
 * ofertas distintas.
 */
export async function comoCompra(sql: Sql, organismo: string, hoy = new Date()): Promise<ComoCompra | null> {
  const { anio, mes } = mesLimite(hoy);
  const filas = await sql<
    {
      licitaciones: number;
      con_competencia: number;
      gano_el_mas_barato: number;
      sin_adjudicar: number;
      paga: string | null;
      oferentes: string | null;
    }[]
  >`
    with del_organismo as (
      select * from ofertas
      where organismo = ${organismo} and (anio, mes) <= (${anio}, ${mes})
    ),
    ganadora as (
      select codigo_licitacion, min(monto) as monto, min(lineas) as lineas
      from del_organismo where gano group by codigo_licitacion
    ),
    por_licitacion as (
      select l.codigo_licitacion,
             count(*)::int as oferentes,
             sum(l.adjudicado) as adjudicado,
             max(l.presupuesto) as presupuesto,
             -- Comparables: las que cubren las mismas líneas que la ganadora.
             count(*) filter (where g.lineas is not null and l.lineas = g.lineas)::int as comparables,
             min(l.monto) filter (where g.lineas is not null and l.lineas = g.lineas) as menor,
             max(g.monto) as monto_ganador
      from del_organismo l
      left join ganadora g on g.codigo_licitacion = l.codigo_licitacion
      group by l.codigo_licitacion
    )
    select count(*)::int as licitaciones,
           count(*) filter (where comparables >= 2)::int as con_competencia,
           count(*) filter (where comparables >= 2 and monto_ganador <= menor)::int as gano_el_mas_barato,
           count(*) filter (where adjudicado = 0)::int as sin_adjudicar,
           percentile_cont(0.5) within group (
             order by case when presupuesto > 0 and adjudicado > 0 and adjudicado <= ${TOPE_ADJUDICADO}
                           then adjudicado / presupuesto end
           ) as paga,
           avg(oferentes) as oferentes
    from por_licitacion`;
  const f = filas[0];
  if (!f || f.licitaciones < MINIMO_LICITACIONES) return null;
  return {
    organismo,
    licitaciones: f.licitaciones,
    ganaElMasBarato: f.con_competencia > 0 ? f.gano_el_mas_barato / f.con_competencia : null,
    conCompetencia: f.con_competencia,
    pagaElPresupuesto: f.paga === null ? null : Number(f.paga),
    sinAdjudicar: f.licitaciones > 0 ? f.sin_adjudicar / f.licitaciones : null,
    oferentesTipicos: f.oferentes === null ? null : Number(f.oferentes),
  };
}

/**
 * Lo mismo que `ganaElMasBarato`, pero en todo el mercado: sin esa referencia,
 * "81 %" no dice nada. Oferente.cl muestra justo eso ("normal 65 %") y es la
 * mitad del valor del indicador.
 */
export async function ganaElMasBaratoEnElMercado(sql: Sql, hoy = new Date()): Promise<number | null> {
  const { anio, mes } = mesLimite(hoy);
  const filas = await sql<{ con_competencia: number; gano_el_mas_barato: number }[]>`
    with ganadora as (
      select codigo_licitacion, min(monto) as monto, min(lineas) as lineas
      from ofertas where gano and (anio, mes) <= (${anio}, ${mes})
      group by codigo_licitacion
    ),
    por_licitacion as (
      select g.codigo_licitacion,
             count(*)::int as comparables,
             min(o.monto) as menor,
             max(g.monto) as monto_ganador
      from ganadora g
      join ofertas o on o.codigo_licitacion = g.codigo_licitacion and o.lineas = g.lineas
      group by g.codigo_licitacion
    )
    select count(*) filter (where comparables >= 2)::int as con_competencia,
           count(*) filter (where comparables >= 2 and monto_ganador <= menor)::int as gano_el_mas_barato
    from por_licitacion`;
  const f = filas[0];
  return f && f.con_competencia >= MINIMO_LICITACIONES ? f.gano_el_mas_barato / f.con_competencia : null;
}
