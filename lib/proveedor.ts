// La historia de un proveedor: qué ofertó, qué perdió, contra quién y a qué
// precio (Fase 7, paso 7). Es el equivalente a `competitors`, `versus`,
// `insight` e `history` de oferente.cl, con la diferencia de que acá no hace
// falta cuenta: basta el RUT, que es un dato público de quien oferta.
//
// Todo sale de `ofertas` (migración 007). Antes de ella solo se guardaba el
// total mensual por proveedor, que dice cuántas ganó pero no contra quién
// perdió, que es justo lo que un proveedor pregunta.
//
// Las consultas van UNA TRAS OTRA y nunca con `Promise.all`: el pooler en modo
// transacción deja colgadas sin error las que comparten conexión (ver `db()`).
import type { Sql } from "./db.ts";
import { canonizarRut } from "./perfil.ts";

// Dos ofertas de la misma licitación solo son comparables por monto si cubren
// el mismo número de líneas (`o.lineas = g.lineas`, repetido en las consultas
// de abajo): `monto` es la suma de los precios unitarios, así que quien ofertó
// a 3 de 5 líneas suma menos sin ser más barato. Comparar sin esa condición
// diría "ofertaste más barato" de alguien que simplemente ofertó a menos cosas.

export type ResumenProveedor = {
  rut: string;
  nombre: string | null;
  ofertadas: number;
  ganadas: number;
  tasa: number | null;
  adjudicado: number;
  /** De las perdidas comparables: cuántas ofertó más barato que quien ganó. */
  masBaratoYPerdio: number;
  mismoPrecioYPerdio: number;
  masCaro: number;
  /** Perdidas en que la comparación de precio es válida (mismas líneas). */
  comparables: number;
};

export type LicitacionDelProveedor = {
  codigo: string;
  anio: number;
  mes: number;
  organismo: string | null;
  producto: string | null;
  monto: number;
  lineas: number;
  gano: boolean;
  adjudicado: number;
  aproximados: number;
  /** Proveedores que ofertaron, él incluido. */
  oferentes: number;
  ganadorRut: string | null;
  ganadorNombre: string | null;
  ganadorMonto: number | null;
  ganadorLineas: number | null;
};

export type Competidor = {
  rut: string;
  nombre: string | null;
  /** Veces que ganó una licitación donde este proveedor perdió. */
  veces: number;
  /** De esas, en cuántas este proveedor había ofertado más barato. */
  vecesSiendoMasCaro: number;
};

export type OrganismoDelProveedor = { organismo: string; ofertadas: number; ganadas: number };

/** Resumen de un proveedor. Devuelve ceros, no `null`, si no ofertó nunca. */
export async function resumenDeProveedor(sql: Sql, rutCrudo: string): Promise<ResumenProveedor> {
  const rut = canonizarRut(rutCrudo);
  const [t] = await sql<{ ofertadas: string; ganadas: string; adjudicado: string }[]>`
    select count(*) as ofertadas, count(*) filter (where gano) as ganadas, coalesce(sum(adjudicado), 0) as adjudicado
    from ofertas where rut = ${rut}
  `;
  const [c] = await sql<{ barato: string; igual: string; caro: string }[]>`
    select
      count(*) filter (where o.monto < g.monto) as barato,
      count(*) filter (where o.monto = g.monto) as igual,
      count(*) filter (where o.monto > g.monto) as caro
    from ofertas o
    join lateral (
      select y.monto, y.lineas from ofertas y
      where y.codigo_licitacion = o.codigo_licitacion and y.gano and y.rut <> o.rut
      order by y.monto asc limit 1
    ) g on o.lineas = g.lineas
    where o.rut = ${rut} and not o.gano
  `;
  const [p] = await sql<{ nombre: string }[]>`select nombre from proveedores where rut = ${rut}`;
  const ofertadas = Number(t?.ofertadas ?? 0);
  const ganadas = Number(t?.ganadas ?? 0);
  const masBaratoYPerdio = Number(c?.barato ?? 0);
  const mismoPrecioYPerdio = Number(c?.igual ?? 0);
  const masCaro = Number(c?.caro ?? 0);
  return {
    rut,
    nombre: p?.nombre ?? null,
    ofertadas,
    ganadas,
    tasa: ofertadas > 0 ? ganadas / ofertadas : null,
    adjudicado: Number(t?.adjudicado ?? 0),
    masBaratoYPerdio,
    mismoPrecioYPerdio,
    masCaro,
    comparables: masBaratoYPerdio + mismoPrecioYPerdio + masCaro,
  };
}

/**
 * Sus licitaciones, de la más nueva a la más vieja, con quién ganó cada una.
 *
 * Una licitación puede tener VARIOS adjudicados, uno por línea; acá se muestra
 * el de menor monto entre los demás, que es el rival más directo. Por eso
 * `ganadorRut` puede venir con valor aunque este proveedor también haya ganado.
 */
export async function historialDeProveedor(sql: Sql, rutCrudo: string, limite = 100): Promise<LicitacionDelProveedor[]> {
  const rut = canonizarRut(rutCrudo);
  const filas = await sql<
    {
      codigo_licitacion: string;
      anio: number;
      mes: number;
      organismo: string | null;
      producto: string | null;
      monto: string;
      lineas: number;
      gano: boolean;
      adjudicado: string;
      aproximados: number;
      oferentes: number;
      ganador_rut: string | null;
      ganador_nombre: string | null;
      ganador_monto: string | null;
      ganador_lineas: number | null;
    }[]
  >`
    select o.codigo_licitacion, o.anio, o.mes, o.organismo, o.producto, o.monto, o.lineas, o.gano,
           o.adjudicado, o.aproximados, c.oferentes,
           g.rut as ganador_rut, pr.nombre as ganador_nombre, g.monto as ganador_monto, g.lineas as ganador_lineas
    from ofertas o
    join lateral (select count(*)::int as oferentes from ofertas x where x.codigo_licitacion = o.codigo_licitacion) c on true
    left join lateral (
      select y.rut, y.monto, y.lineas from ofertas y
      where y.codigo_licitacion = o.codigo_licitacion and y.gano and y.rut <> o.rut
      order by y.monto asc limit 1
    ) g on true
    left join proveedores pr on pr.rut = g.rut
    where o.rut = ${rut}
    order by o.anio desc, o.mes desc, o.codigo_licitacion
    limit ${limite}
  `;
  return filas.map((f) => ({
    codigo: f.codigo_licitacion,
    anio: f.anio,
    mes: f.mes,
    organismo: f.organismo,
    producto: f.producto,
    monto: Number(f.monto),
    lineas: f.lineas,
    gano: f.gano,
    adjudicado: Number(f.adjudicado),
    aproximados: f.aproximados,
    oferentes: f.oferentes,
    ganadorRut: f.ganador_rut,
    ganadorNombre: f.ganador_nombre,
    ganadorMonto: f.ganador_monto === null ? null : Number(f.ganador_monto),
    ganadorLineas: f.ganador_lineas,
  }));
}

/** Quién le gana más seguido, de más a menos veces. */
export async function competidoresDeProveedor(sql: Sql, rutCrudo: string, limite = 20): Promise<Competidor[]> {
  const rut = canonizarRut(rutCrudo);
  const filas = await sql<{ rut: string; nombre: string | null; veces: string; caro: string }[]>`
    select g.rut, pr.nombre, count(*) as veces,
           count(*) filter (where o.monto < g.monto and o.lineas = g.lineas) as caro
    from ofertas o
    join ofertas g on g.codigo_licitacion = o.codigo_licitacion and g.gano and g.rut <> o.rut
    left join proveedores pr on pr.rut = g.rut
    where o.rut = ${rut} and not o.gano
    group by g.rut, pr.nombre
    order by count(*) desc, g.rut
    limit ${limite}
  `;
  return filas.map((f) => ({ rut: f.rut, nombre: f.nombre, veces: Number(f.veces), vecesSiendoMasCaro: Number(f.caro) }));
}

/** En qué organismos compite, de más a menos ofertas. */
export async function organismosDeProveedor(sql: Sql, rutCrudo: string, limite = 20): Promise<OrganismoDelProveedor[]> {
  const rut = canonizarRut(rutCrudo);
  const filas = await sql<{ organismo: string; ofertadas: string; ganadas: string }[]>`
    select organismo, count(*) as ofertadas, count(*) filter (where gano) as ganadas
    from ofertas where rut = ${rut} and organismo is not null
    group by organismo order by count(*) desc, organismo limit ${limite}
  `;
  return filas.map((f) => ({ organismo: f.organismo, ofertadas: Number(f.ofertadas), ganadas: Number(f.ganadas) }));
}

// ─── Compras Ágiles ganadas ────────────────────────────────────────────────

/** Una Compra Ágil que ganó, desde `compras_ganadas` (migración 010). */
export type CompraAgilGanada = {
  codigoOrden: string;
  anio: number;
  mes: number;
  organismo: string | null;
  nombre: string | null;
  monto: number | null;
  estado: string | null;
  producto: string | null;
  /** La cotización de la que viene, para enlazarla con la compra ágil. */
  cotizacion: string | null;
  aproximado: boolean;
};

/**
 * Lo que ganó por Compra Ágil, de lo más nuevo a lo más viejo.
 *
 * Va aparte del historial de licitaciones y no mezclado con él: son dos cosas
 * distintas. En una licitación se sabe contra quién compitió y a qué precio
 * ofertó cada uno; en una Compra Ágil el CSV solo trae la orden ganadora, así
 * que no hay con quién comparar. Juntarlas en una sola tabla haría creer que
 * las columnas de "quién ganó" están vacías por falta de dato y no porque la
 * pregunta no aplica.
 */
export async function comprasAgilesGanadas(sql: Sql, rutCrudo: string, limite = 100): Promise<CompraAgilGanada[]> {
  const rut = canonizarRut(rutCrudo);
  const filas = await sql<
    {
      codigo_orden: string;
      anio: number;
      mes: number;
      organismo: string | null;
      nombre: string | null;
      monto: string | null;
      estado: string | null;
      producto: string | null;
      cotizacion: string | null;
      aproximado: boolean;
    }[]
  >`
    select codigo_orden, anio, mes, organismo, nombre, monto, estado, producto, cotizacion, aproximado
    from compras_ganadas
    where rut = ${rut}
    order by anio desc, mes desc, fecha_envio desc nulls last, codigo_orden
    limit ${limite}`;
  return filas.map((f) => ({
    codigoOrden: f.codigo_orden,
    anio: Number(f.anio),
    mes: Number(f.mes),
    organismo: f.organismo,
    nombre: f.nombre,
    // Postgres devuelve `numeric` como string.
    monto: f.monto === null ? null : Number(f.monto),
    estado: f.estado,
    producto: f.producto,
    cotizacion: f.cotizacion,
    aproximado: f.aproximado,
  }));
}

/** Cuántas Compras Ágiles ganó y cuánto suman, para el encabezado de su ficha. */
export async function resumenCompraAgil(sql: Sql, rutCrudo: string): Promise<{ ganadas: number; monto: number }> {
  const rut = canonizarRut(rutCrudo);
  // Una orden cancelada no es una venta: no se suma al monto, pero tampoco se
  // esconde de la lista, porque el proveedor sí la ganó y después se cayó.
  const [t] = await sql<{ ganadas: string; monto: string }[]>`
    select count(*) as ganadas,
           coalesce(sum(monto) filter (where lower(coalesce(estado, '')) <> 'cancelada'), 0) as monto
    from compras_ganadas where rut = ${rut}`;
  return { ganadas: Number(t?.ganadas ?? 0), monto: Number(t?.monto ?? 0) };
}
