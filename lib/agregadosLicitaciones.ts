// Agregados de licitaciones desde el CSV mensual de Datos Abiertos (Fase 6,
// paso 3). Recorre las filas UNA vez, guarda solo agregados en memoria y los
// escribe en Postgres: las filas crudas se descartan al leerlas.
//
// Una fila del CSV es una línea de producto de una oferta de una licitación.
// Reusa el lector de `datosAbiertos.ts` y el registro de `archivos.ts`.
import { registrarArchivo } from "./archivos.ts";
import { campo, esAproximado, numeroCampo, type Tabla } from "./datosAbiertos.ts";
import { canonizarRut } from "./perfil.ts";
import type { Sql } from "./db.ts";

/**
 * Nombres de columna posibles para cada dato, en orden de preferencia. Los
 * primeros cuatro y `oferta`/`monto` salen del contrato del PLAN (Fase 6); el
 * código de licitación, el organismo y el presupuesto NO están verificados
 * contra un encabezado real, por eso aceptan alternativas. Si ninguna existe,
 * `resolverColumnas` falla con un mensaje claro en vez de agregar basura.
 *
 * VERIFICADAS el 2026-12-27 contra lic-da/2026-11.zip, con
 * `scripts/diagnosticoColumnas.ts`: las ocho existen con el primer nombre de su
 * lista. El CSV trae 110 columnas.
 */
export const COLUMNAS = {
  licitacion: ["CodigoExterno", "Codigo", "CodigoLicitacion"],
  organismo: ["CodigoOrganismo", "CodigoUnidad", "RutUnidad"],
  nombreOrganismo: ["NombreOrganismo"],
  producto: ["CodigoProductoONU"],
  proveedor: ["RutProveedor"],
  nombre: ["NombreProveedor", "Nombre Proveedor"],
  precio: ["MontoUnitarioOferta"],
  seleccionada: ["Oferta seleccionada"],
  adjudicado: ["MontoLineaAdjudica"],
  presupuesto: ["MontoEstimado"],
} as const;

type Logica = keyof typeof COLUMNAS;
const OBLIGATORIAS: Logica[] = ["licitacion", "organismo", "producto", "proveedor", "precio", "seleccionada"];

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
    throw new Error(`Faltan columnas en el CSV de licitaciones: ${faltan.join(", ")}. El CSV trae: ${hay}`);
  }
  return r;
}

/**
 * Si esta línea de oferta fue la elegida. `null` cuando el valor no se entiende.
 *
 * La columna NO trae "Si"/"No", que es lo que suponía el lector genérico: trae
 * "Seleccionada" y "No Seleccionada" (verificado el 2026-12-27 sobre 20.000
 * filas de 2026-11: 1.877 y 18.123). Por eso `siNo` devolvía `null` en todas y
 * nadie ganaba nunca: `win_rate_proveedores` quedó con `ganadas` en cero en sus
 * 89.157 filas y `agregados_licitaciones` con `adjudicado` en cero en 117.541.
 *
 * Ojo con la comparación: "No Seleccionada" **contiene** "Seleccionada", así que
 * cualquier `includes` daría ganador a todo el mundo. Se compara el texto entero.
 * Se aceptan además "Si"/"No" por si el formato vuelve a cambiar.
 */
export function interpretarSeleccionada(valor: string | null): boolean | null {
  if (valor === null) return null;
  const v = valor.trim().toLowerCase();
  if (v === "seleccionada" || v === "si" || v === "sí" || v === "1" || v === "true") return true;
  if (v === "no seleccionada" || v === "no" || v === "0" || v === "false") return false;
  return null;
}

/** Cuantil con interpolación lineal (el método por defecto de Excel y numpy). `v` debe venir ordenado. */
export function cuantil(v: number[], q: number): number {
  if (v.length === 0) throw new Error("Cuantil de una lista vacía");
  const pos = (v.length - 1) * q;
  const base = Math.floor(pos);
  const resto = pos - base;
  return v[base + 1] === undefined ? v[base] : v[base] + resto * (v[base + 1] - v[base]);
}

export type AgregadoProducto = {
  producto: string;
  organismo: string;
  ofertas: number;
  proveedores: number;
  licitaciones: number;
  precioMediana: number;
  precioP25: number;
  precioP75: number;
  preciosAproximados: number;
  /** Suma del presupuesto de las licitaciones distintas del grupo (de la licitacion completa, no del producto). */
  presupuestoLicitaciones: number | null;
  adjudicado: number;
};

export type WinRate = { rut: string; ofertadas: number; ganadas: number };

/**
 * Lo que un proveedor ofertó a una licitación: una fila por decisión comercial,
 * no por línea de producto. Es el dato que responde "contra quién perdí y a
 * qué precio", y hasta la migración 007 se descartaba al cerrar el mes.
 */
export type Oferta = {
  licitacion: string;
  rut: string;
  organismo: string | null;
  /** Suma de los precios unitarios de sus líneas. Comparable solo dentro de la misma licitación. */
  monto: number;
  lineas: number;
  gano: boolean;
  adjudicado: number;
  aproximados: number;
  /** UNSPSC de su línea más cara: la que mejor describe qué vendía. */
  producto: string | null;
  /** Presupuesto de la licitación completa, o `null` si el organismo no lo declaró. */
  presupuesto: number | null;
};

export type ResultadoMes = {
  filas: number;
  licitaciones: number;
  productos: AgregadoProducto[];
  proveedores: WinRate[];
  ofertas: Oferta[];
  /** Nombre de cada proveedor visto este mes, para la tabla `proveedores`. */
  nombres: { rut: string; nombre: string }[];
  /** Nombre de cada organismo visto este mes, para la tabla `organismos`. */
  organismos: { codigo: string; nombre: string }[];
};

/** Lo que se acumula de un par (licitación, proveedor) mientras se recorre el CSV. */
type Participacion = {
  gano: boolean;
  organismo: string | null;
  monto: number;
  lineas: number;
  adjudicado: number;
  aproximados: number;
  producto: string | null;
  /** Precio de su línea más cara, para quedarse con el producto de esa línea. */
  mayor: number;
  presupuesto: number | null;
};

type Grupo = {
  precios: number[];
  aproximados: number;
  ruts: Set<string>;
  licitaciones: Set<string>;
  presupuestos: Map<string, number>;
  adjudicado: number;
};

/**
 * Lo adjudicado en las lineas del producto, como porcentaje del presupuesto de
 * TODAS las licitaciones donde aparece el producto, o `null` si no hay presupuesto.
 *
 * Es una COTA INFERIOR, no el porcentaje del presupuesto del producto: `MontoEstimado`
 * es el presupuesto de la licitacion completa y el CSV no dice cuanto toca a cada
 * linea, asi que no se puede prorratear sin inventar. Prometer mas que esto sesgaba
 * el dato hacia abajo en las licitaciones de varios productos. Mostrarlo como "hasta
 * ahora se adjudico al menos X % del presupuesto de las licitaciones que lo incluyen".
 */
export function porcentajeSobrePresupuestoDeLicitaciones(
  a: Pick<AgregadoProducto, "presupuestoLicitaciones" | "adjudicado">,
): number | null {
  return a.presupuestoLicitaciones && a.presupuestoLicitaciones > 0 ? (a.adjudicado / a.presupuestoLicitaciones) * 100 : null;
}

/**
 * Recorre la tabla y devuelve los agregados del mes. En memoria solo quedan los
 * precios del mes (números) y conjuntos de códigos; ninguna fila completa.
 */
export async function agregarMes(tabla: Tabla): Promise<ResultadoMes> {
  const col = resolverColumnas(tabla.indice);
  const ix = tabla.indice;
  const grupos = new Map<string, Grupo>();
  // (licitación, rut) -> lo que ofertó ese proveedor a esa licitación
  const participaciones = new Map<string, Participacion>();
  /** rut -> nombre. Aparte de las ofertas: 34.319 proveedores contra 315.000 ofertas. */
  const nombres = new Map<string, string>();
  /** código -> nombre del organismo. Son ~1.100 contra 315.000 ofertas. */
  const organismos = new Map<string, string>();
  const licitaciones = new Set<string>();
  /** Valores de "Oferta seleccionada" que no se entendieron, para el aviso. */
  const desconocidos = new Map<string, number>();
  /** Filas de oferta cuyo valor de "Oferta seleccionada" sí se entendió. */
  let entendidas = 0;
  let filas = 0;

  for await (const fila of tabla.filas) {
    filas++;
    const lic = campo(fila, ix, col.licitacion!);
    const org = campo(fila, ix, col.organismo!);
    const prod = campo(fila, ix, col.producto!);
    const rutCrudo = campo(fila, ix, col.proveedor!);
    // Se guarda canónico: la fuente mezcla "78.307.503-2" y "78307503-2", y sin
    // esto la consulta por RUT no encuentra al proveedor que sí está.
    const rut = rutCrudo ? canonizarRut(rutCrudo) : null;
    const precio = numeroCampo(fila, ix, col.precio!);
    if (!lic) continue;
    licitaciones.add(lic);
    // Antes del `continue` de abajo a propósito: una línea sin oferente sigue
    // diciendo cómo se llama el organismo, y es la única fuente del nombre para
    // los ~1.100 organismos del histórico. La tabla `licitaciones`, que lo
    // traía hasta ahora, solo tiene los que se consultaron por la API: seis.
    if (org && col.nombreOrganismo && !organismos.has(org)) {
      const no = campo(fila, ix, col.nombreOrganismo);
      if (no) organismos.set(org, no);
    }
    // Sin proveedor o sin precio no hay oferta: es una línea de la licitación sin postulantes.
    if (!rut || precio === null || precio <= 0) continue;

    const crudoSeleccion = campo(fila, ix, col.seleccionada!);
    const seleccion = interpretarSeleccionada(crudoSeleccion);
    // Un valor que no se entiende se cuenta: es la señal de que el formato
    // cambió. Tratarlo como "no ganó" sin avisar fue justo el error anterior.
    if (seleccion === null) {
      if (desconocidos.size <= 10) {
        desconocidos.set(crudoSeleccion ?? "(vacío)", (desconocidos.get(crudoSeleccion ?? "(vacío)") ?? 0) + 1);
      }
    } else {
      entendidas++;
    }
    const gano = seleccion === true;
    const clave = `${lic}\u0000${rut}`;
    let p = participaciones.get(clave);
    if (!p) {
      p = { gano: false, organismo: null, monto: 0, lineas: 0, adjudicado: 0, aproximados: 0, producto: null, mayor: 0, presupuesto: null };
      participaciones.set(clave, p);
    }
    p.gano ||= gano;
    p.monto += precio;
    p.lineas++;
    if (!p.organismo && org) p.organismo = org;
    if (esAproximado(fila, ix, col.precio!)) p.aproximados++;
    // Se guarda el producto de su línea más cara: es la que mejor describe qué
    // vendía, y guardar todas multiplicaría la tabla por línea de producto.
    if (prod && precio > p.mayor) {
      p.mayor = precio;
      p.producto = prod;
    }
    if (gano && col.adjudicado) p.adjudicado += numeroCampo(fila, ix, col.adjudicado) ?? 0;
    // Se lee acá y no junto al del grupo porque aquel está después del
    // `continue` de abajo: una licitación sin organismo o sin producto no entra
    // a los agregados, pero su oferta sí, y perdería el presupuesto.
    if (p.presupuesto === null && col.presupuesto) {
      const pres = numeroCampo(fila, ix, col.presupuesto);
      if (pres !== null && pres > 0) p.presupuesto = pres;
    }
    if (col.nombre) {
      const n = campo(fila, ix, col.nombre);
      if (n) nombres.set(rut, n);
    }

    if (!org || !prod) continue;
    const kg = `${prod}\u0000${org}`;
    let g = grupos.get(kg);
    if (!g) {
      g = { precios: [], aproximados: 0, ruts: new Set(), licitaciones: new Set(), presupuestos: new Map(), adjudicado: 0 };
      grupos.set(kg, g);
    }
    g.precios.push(precio);
    if (esAproximado(fila, ix, col.precio!)) g.aproximados++;
    g.ruts.add(rut);
    g.licitaciones.add(lic);
    if (col.presupuesto) {
      const p = numeroCampo(fila, ix, col.presupuesto);
      if (p !== null && p > 0) g.presupuestos.set(lic, p);
    }
    if (gano && col.adjudicado) g.adjudicado += numeroCampo(fila, ix, col.adjudicado) ?? 0;
  }

  const productos: AgregadoProducto[] = [];
  for (const [kg, g] of grupos) {
    const [producto, organismo] = kg.split("\u0000");
    const v = g.precios.sort((a, b) => a - b);
    let presupuestoLicitaciones: number | null = null;
    for (const p of g.presupuestos.values()) presupuestoLicitaciones = (presupuestoLicitaciones ?? 0) + p;
    productos.push({
      producto,
      organismo,
      ofertas: v.length,
      proveedores: g.ruts.size,
      licitaciones: g.licitaciones.size,
      precioMediana: cuantil(v, 0.5),
      precioP25: cuantil(v, 0.25),
      precioP75: cuantil(v, 0.75),
      preciosAproximados: g.aproximados,
      presupuestoLicitaciones,
      adjudicado: g.adjudicado,
    });
  }

  const porRut = new Map<string, WinRate>();
  const ofertas: Oferta[] = [];
  for (const [clave, p] of participaciones) {
    const [licitacion, rut] = clave.split("\u0000");
    const w = porRut.get(rut) ?? { rut, ofertadas: 0, ganadas: 0 };
    w.ofertadas++;
    if (p.gano) w.ganadas++;
    porRut.set(rut, w);
    ofertas.push({
      licitacion,
      rut,
      organismo: p.organismo,
      monto: p.monto,
      lineas: p.lineas,
      gano: p.gano,
      adjudicado: p.adjudicado,
      aproximados: p.aproximados,
      producto: p.producto,
      presupuesto: p.presupuesto,
    });
  }

  // Lo que delata al lector roto no es que nadie gane —un mes puede traer puras
  // ofertas perdedoras, y una licitación desierta es un dato legítimo— sino que
  // NINGÚN valor de la columna se entienda. Así estuvo nueve meses: `siNo`
  // devolvía `null` en todas las filas y la base guardaba ceros sin que nada
  // fallara. Mejor caerse acá que escribir otro mes de ceros.
  if (entendidas === 0 && desconocidos.size > 0) {
    const vistos = [...desconocidos.entries()].map(([v, n]) => `${JSON.stringify(v)} (${n})`).join(", ");
    throw new Error(
      `No se entendió ningún valor de la columna "${col.seleccionada}", así que no se sabe quién ganó. ` +
        `Trajo: ${vistos}. Revisa el formato con scripts/diagnosticoColumnas.ts antes de volver a cargar.`,
    );
  }

  return {
    filas,
    licitaciones: licitaciones.size,
    productos,
    proveedores: [...porRut.values()],
    ofertas,
    nombres: [...nombres].map(([rut, nombre]) => ({ rut, nombre })),
    organismos: [...organismos].map(([codigo, nombre]) => ({ codigo, nombre })),
  };
}

const LOTE = 1000;

/** Reemplaza los agregados del mes por los nuevos, en una transacción. */
export async function guardarMes(sql: Sql, anio: number, mes: number, r: ResultadoMes): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from agregados_licitaciones where anio = ${anio} and mes = ${mes}`;
    await tx`delete from win_rate_proveedores where anio = ${anio} and mes = ${mes}`;
    await tx`delete from ofertas where anio = ${anio} and mes = ${mes}`;
    for (let i = 0; i < r.productos.length; i += LOTE) {
      const filas = r.productos.slice(i, i + LOTE).map((a) => ({
        producto: a.producto,
        organismo: a.organismo,
        anio,
        mes,
        ofertas: a.ofertas,
        proveedores: a.proveedores,
        licitaciones: a.licitaciones,
        precio_mediana: a.precioMediana,
        precio_p25: a.precioP25,
        precio_p75: a.precioP75,
        precios_aproximados: a.preciosAproximados,
        presupuesto_licitaciones: a.presupuestoLicitaciones,
        adjudicado: a.adjudicado,
      }));
      await tx`insert into agregados_licitaciones ${tx(filas)}`;
    }
    for (let i = 0; i < r.proveedores.length; i += LOTE) {
      const filas = r.proveedores.slice(i, i + LOTE).map((w) => ({ rut: w.rut, anio, mes, ofertadas: w.ofertadas, ganadas: w.ganadas }));
      await tx`insert into win_rate_proveedores ${tx(filas)}`;
    }
    for (let i = 0; i < r.ofertas.length; i += LOTE) {
      const filas = r.ofertas.slice(i, i + LOTE).map((o) => ({
        codigo_licitacion: o.licitacion,
        rut: o.rut,
        anio,
        mes,
        organismo: o.organismo,
        monto: o.monto,
        lineas: o.lineas,
        gano: o.gano,
        adjudicado: o.adjudicado,
        aproximados: o.aproximados,
        producto: o.producto,
        presupuesto: o.presupuesto,
      }));
      // Upsert y no un insert a secas: una misma licitación aparece en el CSV
      // de VARIOS meses —se publica en uno y se adjudica en otro—, así que el
      // par (licitación, proveedor) choca entre archivos. Es la misma oferta
      // vista dos veces, no dos ofertas, y por eso la clave no lleva el mes.
      //
      // El `where` se queda con la versión más nueva pase lo que pase: la carga
      // histórica retrocede del mes actual hacia atrás, así que sin él un
      // archivo viejo pisaría el resultado ya adjudicado con el estado de
      // cuando la licitación todavía estaba abierta.
      await tx`
        insert into ofertas ${tx(filas)}
        on conflict (codigo_licitacion, rut) do update set
          anio = excluded.anio,
          mes = excluded.mes,
          organismo = excluded.organismo,
          monto = excluded.monto,
          lineas = excluded.lineas,
          gano = excluded.gano,
          adjudicado = excluded.adjudicado,
          aproximados = excluded.aproximados,
          producto = excluded.producto,
          presupuesto = excluded.presupuesto
        where (excluded.anio, excluded.mes) >= (ofertas.anio, ofertas.mes)
      `;
    }
    // Los nombres no se borran por mes: un proveedor que dejó de ofertar sigue
    // apareciendo como competidor en las licitaciones viejas, y sin su nombre
    // la página mostraría un RUT pelado. Se actualiza el que cambió.
    for (let i = 0; i < r.nombres.length; i += LOTE) {
      const filas = r.nombres.slice(i, i + LOTE).map((n) => ({ rut: n.rut, nombre: n.nombre }));
      await tx`insert into proveedores ${tx(filas)} on conflict (rut) do update set nombre = excluded.nombre, visto = now()`;
    }
    for (let i = 0; i < r.organismos.length; i += LOTE) {
      const filas = r.organismos.slice(i, i + LOTE).map((o) => ({ codigo: o.codigo, nombre: o.nombre }));
      await tx`insert into organismos ${tx(filas)} on conflict (codigo) do update set nombre = excluded.nombre, visto = now()`;
    }
  });
}

/**
 * Agrega y guarda un mes, y recién entonces lo anota en `archivos_procesados`
 * (si la corrida se cae antes, el mes se reprocesa entero).
 */
export async function procesarMes(sql: Sql, tabla: Tabla, anio: number, mes: number, etag?: string | null): Promise<ResultadoMes> {
  const r = await agregarMes(tabla);
  await guardarMes(sql, anio, mes, r);
  await registrarArchivo(sql, { fuente: "licitaciones", anio, mes, etag, filas: r.filas, registros: r.licitaciones });
  return r;
}

export type FilaAgregado = AgregadoProducto & { anio: number; mes: number; porcentajeSobrePresupuestoDeLicitaciones: number | null };

/** Agregados de un producto, del mes más nuevo al más viejo; opcionalmente de un solo organismo. */
export async function agregadosDeProducto(sql: Sql, producto: string, organismo?: string): Promise<FilaAgregado[]> {
  const filas = await sql<Record<string, string | number | null>[]>`
    select * from agregados_licitaciones
    where producto = ${producto} ${organismo ? sql`and organismo = ${organismo}` : sql``}
    order by anio desc, mes desc, organismo
  `;
  return filas.map((f) => {
    const a = {
      producto: String(f.producto),
      organismo: String(f.organismo),
      anio: Number(f.anio),
      mes: Number(f.mes),
      ofertas: Number(f.ofertas),
      proveedores: Number(f.proveedores),
      licitaciones: Number(f.licitaciones),
      precioMediana: Number(f.precio_mediana),
      precioP25: Number(f.precio_p25),
      precioP75: Number(f.precio_p75),
      preciosAproximados: Number(f.precios_aproximados),
      presupuestoLicitaciones: f.presupuesto_licitaciones === null ? null : Number(f.presupuesto_licitaciones),
      adjudicado: Number(f.adjudicado),
    };
    return { ...a, porcentajeSobrePresupuestoDeLicitaciones: porcentajeSobrePresupuestoDeLicitaciones(a) };
  });
}

/**
 * Win rate de un proveedor sumando todos los meses guardados.
 *
 * Canoniza el RUT antes de consultar: la tabla lo guarda sin puntos desde la
 * migración 007, pero quien llama puede traerlo como lo escribió una persona.
 */
export async function winRateDeProveedor(sql: Sql, rut: string): Promise<{ ofertadas: number; ganadas: number; tasa: number | null }> {
  const [f] = await sql<{ ofertadas: string | null; ganadas: string | null }[]>`
    select sum(ofertadas) as ofertadas, sum(ganadas) as ganadas from win_rate_proveedores where rut = ${canonizarRut(rut)}
  `;
  const ofertadas = Number(f?.ofertadas ?? 0);
  const ganadas = Number(f?.ganadas ?? 0);
  return { ofertadas, ganadas, tasa: ofertadas > 0 ? ganadas / ofertadas : null };
}
