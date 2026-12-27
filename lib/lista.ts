// "Mi lista de hoy" (Fase 7, paso 3): la consulta que cruza el perfil local con
// las compras abiertas y devuelve los ítems con su calce, las facetas contadas
// y el historial del proveedor.
//
// Es la réplica de `GET /api/v1/company/opportunities` de oferente.cl, con tres
// diferencias deliberadas: no hay cuenta (el perfil llega en la consulta), cada
// número viene con su porqué —así que el calce se puede auditar en pantalla en
// vez de creerle— y la lista trae las dos familias, licitaciones y Compra Ágil,
// mientras que oferente solo cubre Compra Ágil.
//
// Las dos familias viven en tablas distintas y se consultan por separado, porque
// no son la misma cosa con otro nombre: una licitación recibe ofertas, dura
// meses, tiene etapas y publica un monto estimado; una compra ágil recibe
// cotizaciones, dura días, va por llamados y publica un tope de gasto. Cada
// `ItemLista` dice de cuál se trata y qué campos le corresponden, y los que no
// aplican vienen en `null` en vez de rellenarse con el equivalente más parecido.
import { calcular, conviene as calcularConviene, type AporteParte, type CompraParaCalce } from "./calce.ts";
import type { Sql } from "./db.ts";
import { diaChile, ZONA_CHILE } from "./fechas.ts";
import type { PerfilLocal } from "./perfil.ts";
import { MINIMO_OBSERVACIONES } from "./producto.ts";
import { nombreRegion } from "./regiones.ts";

export const POR_PAGINA_LISTA = 20;
/** Tope de `porPagina`, el mismo que declara oferente.cl en su `per_page`. */
export const TOPE_POR_PAGINA = 200;

/**
 * Lo más que se trae de la base para puntuar. El calce se calcula en el
 * servidor sobre cada fila, así que ordenar por calce obliga a puntuar todo
 * antes de paginar: sin tope, un perfil con palabras muy generales traería
 * decenas de miles de filas. Cuando el tope se alcanza, la respuesta lo dice
 * con `truncado` y la pantalla lo muestra; no se finge exactitud.
 */
export const TOPE_CANDIDATOS = 1000;

export const ORDENES_LISTA = ["calce", "conviene", "cierre", "monto", "competencia"] as const;
export type OrdenLista = (typeof ORDENES_LISTA)[number];

export const CIERRES = ["hoy", "manana", "semana"] as const;
export type Cierre = (typeof CIERRES)[number];

export const ESTADOS_LISTA = ["abiertas", "todas"] as const;
export type EstadoLista = (typeof ESTADOS_LISTA)[number];

/**
 * Las dos familias de compra que entran en la lista. Son tablas distintas y
 * procesos distintos —una licitación dura meses y recibe ofertas; una compra
 * ágil dura días y recibe cotizaciones— así que la fila dice cuál es cuál en
 * vez de mezclarlas en un solo molde.
 */
export const TIPOS_COMPRA = ["licitacion", "compra-agil"] as const;
export type TipoCompra = (typeof TIPOS_COMPRA)[number];

export const TIPOS_FILTRO = ["todas", ...TIPOS_COMPRA] as const;
export type TipoFiltro = (typeof TIPOS_FILTRO)[number];

export type FiltrosLista = {
  /** Palabra suelta de esta búsqueda, aparte de las del perfil. */
  q?: string;
  cierre?: Cierre;
  estado: EstadoLista;
  /** Qué familia mostrar: las dos, solo licitaciones o solo Compra Ágil. */
  tipo: TipoFiltro;
  /** Calce mínimo para entrar en la lista, 0 a 100. */
  minCalce: number;
  orden: OrdenLista;
  pagina: number;
  porPagina: number;
};

/** Un parámetro que no se entendió. Va en el 422, con su nombre y su valor. */
export type ErrorParametro = { parametro: string; valor: string; esperado: string };

export const FILTROS_POR_DEFECTO: FiltrosLista = {
  estado: "abiertas",
  tipo: "todas",
  minCalce: 0,
  orden: "calce",
  pagina: 1,
  porPagina: POR_PAGINA_LISTA,
};

/**
 * Lee los filtros de la lista desde los parámetros de la URL.
 *
 * A diferencia de `filtrosDesdeUrl` del buscador, acá un valor que no se
 * entiende **no se descarta en silencio**: vuelve en `errores` y el endpoint
 * responde 422. Quien integra contra esto necesita saber que escribió
 * `orden=precio` y que por eso la lista no vino como esperaba. Los nombres de
 * parámetro que no conocemos sí se ignoran, porque una URL compartida arrastra
 * cosas como `utm_source` y eso no es culpa de nadie.
 */
export function filtrosDeLista(q: URLSearchParams): { filtros: FiltrosLista; errores: ErrorParametro[] } {
  const errores: ErrorParametro[] = [];
  const filtros: FiltrosLista = { ...FILTROS_POR_DEFECTO };

  const texto = q.get("q")?.trim();
  if (texto) filtros.q = texto.slice(0, 200);

  const cierre = q.get("cierre");
  if (cierre) {
    const valido = CIERRES.find((c) => c === cierre);
    if (valido) filtros.cierre = valido;
    else errores.push({ parametro: "cierre", valor: cierre, esperado: CIERRES.join(" | ") });
  }

  const estado = q.get("estado");
  if (estado) {
    const valido = ESTADOS_LISTA.find((e) => e === estado);
    if (valido) filtros.estado = valido;
    else errores.push({ parametro: "estado", valor: estado, esperado: ESTADOS_LISTA.join(" | ") });
  }

  const tipo = q.get("tipo");
  if (tipo) {
    const valido = TIPOS_FILTRO.find((t) => t === tipo);
    if (valido) filtros.tipo = valido;
    else errores.push({ parametro: "tipo", valor: tipo, esperado: TIPOS_FILTRO.join(" | ") });
  }

  const orden = q.get("orden");
  if (orden) {
    const valido = ORDENES_LISTA.find((o) => o === orden);
    if (valido) filtros.orden = valido;
    else errores.push({ parametro: "orden", valor: orden, esperado: ORDENES_LISTA.join(" | ") });
  }

  const minCalce = q.get("minCalce");
  if (minCalce) {
    const n = Number(minCalce);
    if (Number.isInteger(n) && n >= 0 && n <= 100) filtros.minCalce = n;
    else errores.push({ parametro: "minCalce", valor: minCalce, esperado: "un entero de 0 a 100" });
  }

  const pagina = q.get("pagina");
  if (pagina) {
    const n = Number(pagina);
    if (Number.isInteger(n) && n >= 1 && n <= 500) filtros.pagina = n;
    else errores.push({ parametro: "pagina", valor: pagina, esperado: "un entero de 1 a 500" });
  }

  const porPagina = q.get("porPagina");
  if (porPagina) {
    const n = Number(porPagina);
    // El tope se aplica y se avisa: pedir 500 no es un error de quien integra,
    // pero recibir 200 sin saberlo sí sería una sorpresa.
    if (Number.isInteger(n) && n >= 1 && n <= TOPE_POR_PAGINA) filtros.porPagina = n;
    else errores.push({ parametro: "porPagina", valor: porPagina, esperado: `un entero de 1 a ${TOPE_POR_PAGINA}` });
  }

  return { filtros, errores };
}

// ─── Exigencias leídas del texto ───────────────────────────────────────────

/**
 * Exigencias que encarecen ofertar, detectadas en el texto de la compra. Los
 * patrones son a propósito conservadores: preferimos no descontar a descontar
 * por una palabra suelta. No hay campo en la API para esto, así que sale del
 * nombre y la descripción; cuando una compra las declara en sus bases y no en
 * el texto, no las vemos, y la pantalla no afirma lo contrario.
 */
export function exigenciasDelTexto(texto: string): {
  visitaTerreno: boolean;
  muestras: boolean;
  exigeExperiencia: boolean;
} {
  const t = texto
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return {
    visitaTerreno: /visita\s+(a|en|al)?\s*terreno|visita\s+obligatoria|visita\s+tecnica/.test(t),
    muestras: /(entrega|presentacion|presentar|envio|enviar|remitir)\s+(de\s+)?muestras?|muestras?\s+(fisicas?|obligatorias?)/.test(t),
    exigeExperiencia: /experiencia\s+(minima|previa|comprobable|acreditada|demostrable|en\s+contratos)/.test(t),
  };
}

// ─── La consulta ───────────────────────────────────────────────────────────

/**
 * Las palabras del perfil como una consulta de `websearch_to_tsquery`: cada una
 * entre comillas (así "áreas verdes" se busca como frase y no como dos palabras
 * sueltas) y unidas con `or`, porque calzar con una ya hace candidata a la
 * compra. Devuelve `null` si no queda nada que buscar.
 */
export function consultaDePalabras(palabras: string[]): string | null {
  const limpias = palabras.map((p) => p.replace(/["']/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (limpias.length === 0) return null;
  return limpias.map((p) => `"${p}"`).join(" or ");
}

type FilaCruda = {
  codigo: string;
  nombre: string;
  descripcion: string | null;
  estado: string | null;
  organismo_codigo: string | null;
  organismo_nombre: string | null;
  region: string | null;
  comuna: string | null;
  monto_estimado: string | null;
  moneda: string | null;
  fecha_publicacion: Date | null;
  fecha_cierre: Date | null;
  detalle_en: Date | null;
  rubros: string[];
  /** Historia del organismo en los productos de esta compra. */
  ofertas: number;
  licitaciones_historicas: number;
  adjudicado: string | null;
};

/** Lo que devuelve la consulta de compras ágiles abiertas. */
type FilaCrudaCA = {
  codigo: string;
  nombre: string;
  descripcion: string | null;
  estado: string | null;
  organismo_nombre: string | null;
  organismo_rut: string | null;
  region: string | null;
  monto_disponible: string | null;
  moneda: string | null;
  llamado: number | null;
  total_ofertas: number | null;
  plazo_entrega_dias: number | null;
  fecha_publicacion: Date | null;
  fecha_cierre: Date | null;
  detalle_en: Date | null;
  rubros: string[];
};

export type ItemLista = {
  tipo: TipoCompra;
  codigo: string;
  nombre: string;
  estado: string | null;
  organismo: string | null;
  organismoCodigo: string | null;
  region: string | null;
  comuna: string | null;
  /**
   * Monto estimado de una licitación. Texto, no número: `numeric` de Postgres
   * no cabe en un `double`. En una compra ágil siempre es `null`, porque lo que
   * publica es un tope y no un estimado; ese va en `montoDisponible`.
   */
  montoEstimado: string | null;
  /**
   * Tope de gasto de una compra ágil: el organismo declara hasta cuánto puede
   * gastar y lo adjudicado suele ser menos. En una licitación siempre es
   * `null`. Son dos campos y no uno a propósito: llamarlos igual haría pasar un
   * techo por una expectativa, que es justo lo que no queremos decir.
   */
  montoDisponible: string | null;
  moneda: string | null;
  /** ISO 8601 en UTC. */
  cierre: string | null;
  publicacion: string | null;
  rubros: string[];
  /** 0 a 100. */
  calce: number;
  partes: AporteParte[];
  calzaron: string[];
  /** Exigencias detectadas en el texto; se muestran junto al descuento. */
  exigencias: string[];
  /**
   * Monto esperado y competencia esperada, desde `agregados_licitaciones`. Son
   * `null` cuando el grupo no llega al mínimo de observaciones publicables.
   */
  montoEsperado: number | null;
  oferentesEsperados: number | null;
  /** calce × monto esperado ÷ oferentes esperados. Ver `conviene()`. */
  conviene: number;
  /** Cuántas ofertas históricas respaldan los dos números de arriba. */
  observaciones: number;
  /**
   * Cotizaciones que esa compra ágil ya recibió. No es lo mismo que
   * `oferentesEsperados`: esto pasó de verdad y aquello es una expectativa
   * histórica. En una licitación es `null`, porque la API no publica cuántas
   * ofertas lleva una licitación abierta.
   */
  cotizaciones: number | null;
  /**
   * Llamado vigente de una compra ágil: 1 el primero, 2 el segundo, que se abre
   * cuando el primero cierra sin cotizaciones suficientes. Un segundo llamado
   * es una buena noticia para quien cotiza, así que se muestra. `null` en una
   * licitación, que tiene etapas y no llamados.
   */
  llamado: number | null;
  /** Días de plazo de entrega que exige la compra ágil, si los declara. */
  plazoEntregaDias: number | null;
  /**
   * `true` cuando todavía no tenemos su detalle, así que de esta compra solo
   * conocemos lo que trae el listado: sin descripción y sin productos. El calce
   * entonces mira solo el nombre, y eso se dice al abrir el porqué en vez de
   * dejar que un calce bajo parezca un juicio sobre la compra.
   */
  detallePendiente: boolean;
  /**
   * Nuestra ficha, cuando la hay. Una compra ágil todavía no tiene página
   * propia (`/compra-agil/[codigo]` es el paso 8 de la Fase 6), así que viene
   * `null` y la fila no finge un enlace que llevaría a un 404.
   */
  url: string | null;
};

export type Opcion = { valor: string; etiqueta: string; cantidad: number };

export type Facetas = {
  regiones: Opcion[];
  rubros: Opcion[];
  organismos: Opcion[];
  cierre: Opcion[];
  calce: Opcion[];
  /** Cuántas hay de cada familia entre las que calzaron. */
  tipo: Opcion[];
};

export type RespuestaLista = {
  /** Compras que pasaron los filtros de la consulta, antes de puntuar. */
  total: number;
  /** Las que además pasaron el calce mínimo y no quedaron excluidas. */
  coinciden: number;
  pagina: number;
  porPagina: number;
  paginas: number;
  /** `true` si había más candidatas que `TOPE_CANDIDATOS` y se puntuó un corte. */
  truncado: boolean;
  /** Cuántas sacó una palabra de `excluir`, para poder decirlo. */
  excluidas: number;
  items: ItemLista[];
  facetas: Facetas;
  /** Historial del RUT, si vino uno. Nunca se registra en un log. */
  historial: { ofertadas: number; ganadas: number; tasa: number | null } | null;
  /** Lo que hay que decirle a la persona: topes aplicados, datos que faltan. */
  avisos: string[];
};

const TRAMOS_CALCE = [
  { valor: "80", etiqueta: "80 o más", desde: 80 },
  { valor: "60", etiqueta: "60 o más", desde: 60 },
  { valor: "40", etiqueta: "40 o más", desde: 40 },
  { valor: "1", etiqueta: "Cualquiera", desde: 1 },
];

function contar(valores: { valor: string; etiqueta: string }[]): Opcion[] {
  const mapa = new Map<string, Opcion>();
  for (const { valor, etiqueta } of valores) {
    const actual = mapa.get(valor);
    if (actual) actual.cantidad++;
    else mapa.set(valor, { valor, etiqueta, cantidad: 1 });
  }
  return [...mapa.values()].sort((a, b) => b.cantidad - a.cantidad || a.etiqueta.localeCompare(b.etiqueta, "es"));
}

/** El monto con el que entra al orden por monto: el que publique su familia. */
export function montoDeOrden(i: ItemLista): number {
  return Number(i.montoEstimado ?? i.montoDisponible ?? 0);
}

/**
 * Contra cuántos compite, en lo que cada familia publica: una licitación
 * entrega cuántos suelen ofertar y una compra ágil cuántos ya cotizaron.
 * `null` cuando no hay ninguno de los dos.
 */
export function competenciaDeOrden(i: ItemLista): number | null {
  return i.oferentesEsperados ?? i.cotizaciones;
}

/** Cómo se llama cada familia en pantalla. */
export const NOMBRE_TIPO: Record<TipoCompra, string> = {
  licitacion: "Licitación",
  "compra-agil": "Compra Ágil",
};

/**
 * Cómo se escribe en pantalla el estado de una compra ágil. La API v2 los
 * entrega en minúsculas y con guion bajo ("proveedor_seleccionado") y la v1
 * entrega los suyos ya capitalizados ("Publicada"), así que sin esto las dos
 * familias se verían distintas en la misma lista por una diferencia que es solo
 * de formato, y la etiqueta verde de "Publicada" no se pintaría.
 *
 * Los códigos los define `ESTADOS_CA` en lib/compraAgil.ts, que es un módulo de
 * servidor y no se importa acá para no arrastrarlo al navegador; que no se
 * desincronicen lo vigila una prueba en tests/lista.test.ts.
 */
export const GLOSA_ESTADO_CA: Record<string, string> = {
  publicada: "Publicada",
  cerrada: "Cerrada",
  desierta: "Desierta",
  cancelada: "Cancelada",
  proveedor_seleccionado: "Proveedor seleccionado",
};

/**
 * El estado de una compra ágil tal como se muestra. Uno que no conocemos se
 * devuelve como vino: inventarle un nombre escondería que la fuente cambió.
 */
export function glosaEstadoCA(estado: string | null | undefined): string | null {
  if (!estado) return null;
  return GLOSA_ESTADO_CA[estado] ?? estado;
}

/** Días desde hoy (hora de Chile) que abarca cada valor de `cierre`. */
const DIAS_CIERRE: Record<Cierre, number> = { hoy: 0, manana: 1, semana: 7 };

/**
 * Un día "aaaa-mm-dd" más `n` días. La cuenta se hace en UTC a propósito: sobre
 * una fecha sin hora no hay cambio de horario que la corra, y el resultado se
 * compara como texto con otro día de Chile.
 */
function diaMas(dia: string, n: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Arma la lista: trae las candidatas, les calcula el calce, las ordena como se
 * pidió y cuenta las facetas.
 *
 * Las consultas van **una tras otra, nunca con `Promise.all`**: ver el
 * comentario de `db()` en lib/db.ts sobre el pooler de transacciones.
 */
export async function armarLista(
  sql: Sql,
  perfil: PerfilLocal,
  filtros: FiltrosLista,
  origen: string,
): Promise<RespuestaLista> {
  const avisos: string[] = [];
  const consultaPalabras = consultaDePalabras(perfil.palabras);
  const rubros = perfil.rubros;
  const quiere = (t: TipoCompra) => filtros.tipo === "todas" || filtros.tipo === t;

  const condiciones = [
    filtros.estado !== "todas" ? sql`l.codigo_estado = 5 and (l.fecha_cierre is null or l.fecha_cierre > now())` : null,
    filtros.q ? sql`l.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${filtros.q})` : null,
    // El día de cierre se cuenta completo en hora de Chile, igual que el buscador.
    // Los días van con `::int` a la fuerza: sin el tipo, Postgres no sabe cuál
    // de sus varios `date + ?` usar y responde "operator is not unique".
    filtros.cierre
      ? sql`l.fecha_cierre is not null and l.fecha_cierre < (((now() at time zone ${ZONA_CHILE})::date + ${DIAS_CIERRE[filtros.cierre] + 1}::int)::timestamp at time zone ${ZONA_CHILE})`
      : null,
    // El perfil acota las candidatas: calza alguna palabra o es de un rubro suyo.
    // Sin palabras ni rubros no acota nada, y la lista es "todo lo abierto".
    consultaPalabras && rubros.length > 0
      ? sql`(l.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${consultaPalabras}) or exists (select 1 from items i where i.codigo_licitacion = l.codigo and left(i.codigo_producto, 2) = any(${rubros}::text[])))`
      : consultaPalabras
        ? sql`l.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${consultaPalabras})`
        : rubros.length > 0
          ? sql`exists (select 1 from items i where i.codigo_licitacion = l.codigo and left(i.codigo_producto, 2) = any(${rubros}::text[]))`
          : null,
  ].filter((c) => c !== null);

  const where = condiciones.reduce((acc, c, i) => (i === 0 ? sql`where ${c}` : sql`${acc} and ${c}`), sql``);

  // Las mismas reglas, sobre la otra tabla. No es un `union` en SQL a propósito:
  // las dos tablas no tienen las mismas columnas (acá hay llamado, cotizaciones
  // y un tope de gasto; allá etapa, monto estimado y el cruce con los agregados
  // históricos), así que juntarlas en una sola consulta obligaría a rellenar
  // media docena de `null` y a leer después qué era cada fila. Son dos
  // consultas, una tras otra, y se juntan ya convertidas en `ItemLista`.
  const condicionesCA = [
    filtros.estado !== "todas" ? sql`c.estado = 'publicada' and (c.fecha_cierre is null or c.fecha_cierre > now())` : null,
    filtros.q ? sql`c.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${filtros.q})` : null,
    filtros.cierre
      ? sql`c.fecha_cierre is not null and c.fecha_cierre < (((now() at time zone ${ZONA_CHILE})::date + ${DIAS_CIERRE[filtros.cierre] + 1}::int)::timestamp at time zone ${ZONA_CHILE})`
      : null,
    consultaPalabras && rubros.length > 0
      ? sql`(c.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${consultaPalabras}) or exists (select 1 from compras_agiles_productos p where p.codigo_compra = c.codigo and left(p.codigo_producto, 2) = any(${rubros}::text[])))`
      : consultaPalabras
        ? sql`c.busqueda @@ websearch_to_tsquery('es_sin_tildes', ${consultaPalabras})`
        : rubros.length > 0
          ? sql`exists (select 1 from compras_agiles_productos p where p.codigo_compra = c.codigo and left(p.codigo_producto, 2) = any(${rubros}::text[]))`
          : null,
  ].filter((c) => c !== null);

  const whereCA = condicionesCA.reduce((acc, c, i) => (i === 0 ? sql`where ${c}` : sql`${acc} and ${c}`), sql``);

  const crudas = quiere("licitacion")
    ? await sql<FilaCruda[]>`
    select l.codigo, l.nombre, l.descripcion, l.estado, l.organismo_codigo, l.organismo_nombre,
           l.region, l.comuna, l.monto_estimado::text as monto_estimado, l.moneda,
           l.fecha_publicacion, l.fecha_cierre, l.detalle_en,
           coalesce((select array_agg(distinct left(i.codigo_producto, 2))
                     from items i
                     where i.codigo_licitacion = l.codigo and i.codigo_producto ~ '^[0-9]{2}'), '{}') as rubros,
           h.ofertas, h.licitaciones_historicas, h.adjudicado::text as adjudicado
    from licitaciones l
    left join lateral (
      select coalesce(sum(a.ofertas), 0)::int as ofertas,
             coalesce(sum(a.licitaciones), 0)::int as licitaciones_historicas,
             coalesce(sum(a.adjudicado), 0) as adjudicado
      from agregados_licitaciones a
      where a.organismo = l.organismo_codigo
        and exists (select 1 from items i where i.codigo_licitacion = l.codigo and i.codigo_producto = a.producto)
    ) h on true
    ${where}
    order by l.fecha_cierre asc nulls last, l.codigo
    limit ${TOPE_CANDIDATOS}`
    : [];

  const totalLicitaciones = quiere("licitacion")
    ? (await sql<{ total: number }[]>`select count(*)::int as total from licitaciones l ${where}`)[0].total
    : 0;

  const crudasCA = quiere("compra-agil")
    ? await sql<FilaCrudaCA[]>`
    select c.codigo, c.nombre, c.descripcion, c.estado, c.organismo_nombre, c.organismo_rut,
           c.region, c.monto_disponible::text as monto_disponible, c.moneda, c.llamado,
           c.total_ofertas, c.plazo_entrega_dias, c.fecha_publicacion, c.fecha_cierre, c.detalle_en,
           coalesce((select array_agg(distinct left(p.codigo_producto, 2))
                     from compras_agiles_productos p
                     where p.codigo_compra = c.codigo and p.codigo_producto ~ '^[0-9]{2}'), '{}') as rubros
    from compras_agiles c
    ${whereCA}
    order by c.fecha_cierre asc nulls last, c.codigo
    limit ${TOPE_CANDIDATOS}`
    : [];

  const totalComprasAgiles = quiere("compra-agil")
    ? (await sql<{ total: number }[]>`select count(*)::int as total from compras_agiles c ${whereCA}`)[0].total
    : 0;

  const total = totalLicitaciones + totalComprasAgiles;
  // El tope se aplica a cada familia por separado, porque son dos consultas.
  // Se avisa si cualquiera de las dos quedó cortada.
  const truncado =
    (crudas.length >= TOPE_CANDIDATOS && totalLicitaciones > crudas.length) ||
    (crudasCA.length >= TOPE_CANDIDATOS && totalComprasAgiles > crudasCA.length);
  if (truncado) {
    avisos.push(
      `Hay ${total.toLocaleString("es-CL")} compras que pasan tus filtros y se puntuaron las ${TOPE_CANDIDATOS.toLocaleString("es-CL")} que cierran antes de cada tipo. Afina tus palabras o filtra por cierre para no dejar nada fuera.`,
    );
  }

  let excluidas = 0;
  const items: ItemLista[] = [];
  for (const f of crudas) {
    const texto = `${f.nombre} ${f.descripcion ?? ""}`;
    const exigencias = exigenciasDelTexto(texto);
    const compra: CompraParaCalce = {
      codigo: f.codigo,
      nombre: f.nombre,
      descripcion: f.descripcion,
      rubros: f.rubros ?? [],
      region: f.region,
      monto: f.monto_estimado === null ? null : Number(f.monto_estimado),
      ...exigencias,
    };
    const calce = calcular(compra, perfil);
    if (calce.excluida) {
      excluidas++;
      continue;
    }
    if (calce.total < filtros.minCalce) continue;

    // La regla de los 5: nada se publica con menos de MINIMO_OBSERVACIONES
    // ofertas detrás, igual que en /producto/[unspsc]. Sin eso, el monto
    // esperado y la competencia salen `null` y la pantalla lo dice.
    //
    // `adjudicado` solo suma las líneas que traen monto adjudicado, y muchas
    // vienen vacías: cuando da 0 no significa "adjudicó cero pesos", significa
    // que no sabemos. Decir "suele adjudicar $0" sería peor que callarse.
    const hay = f.ofertas >= MINIMO_OBSERVACIONES && f.licitaciones_historicas > 0;
    const adjudicado = Number(f.adjudicado ?? 0);
    const montoEsperado = hay && adjudicado > 0 ? Math.round(adjudicado / f.licitaciones_historicas) : null;
    const oferentesEsperados = hay ? Math.max(1, Math.round(f.ofertas / f.licitaciones_historicas)) : null;

    items.push({
      tipo: "licitacion",
      codigo: f.codigo,
      nombre: f.nombre,
      estado: f.estado,
      organismo: f.organismo_nombre,
      organismoCodigo: f.organismo_codigo,
      region: nombreRegion(f.region),
      comuna: f.comuna,
      montoEstimado: f.monto_estimado,
      montoDisponible: null,
      moneda: f.moneda,
      cierre: f.fecha_cierre ? f.fecha_cierre.toISOString() : null,
      publicacion: f.fecha_publicacion ? f.fecha_publicacion.toISOString() : null,
      rubros: f.rubros ?? [],
      calce: calce.total,
      partes: calce.partes,
      calzaron: calce.calzaron,
      exigencias: [
        exigencias.visitaTerreno ? "visita a terreno" : null,
        exigencias.muestras ? "muestras" : null,
        exigencias.exigeExperiencia ? "experiencia previa" : null,
      ].filter((e): e is string => e !== null),
      montoEsperado,
      oferentesEsperados,
      conviene: calcularConviene(calce.total, montoEsperado, oferentesEsperados),
      observaciones: f.ofertas,
      cotizaciones: null,
      llamado: null,
      plazoEntregaDias: null,
      detallePendiente: f.detalle_en === null,
      url: `${origen}/licitacion/${encodeURIComponent(f.codigo)}`,
    });
  }

  for (const f of crudasCA) {
    const texto = `${f.nombre} ${f.descripcion ?? ""}`;
    // Las mismas reglas de texto que en una licitación. Una compra ágil casi
    // nunca pide visita a terreno —se resuelve en días— pero cuando el texto lo
    // dice, descuenta igual: encarece cotizar lo mismo.
    const exigencias = exigenciasDelTexto(texto);
    const compra: CompraParaCalce = {
      codigo: f.codigo,
      nombre: f.nombre,
      descripcion: f.descripcion,
      rubros: f.rubros ?? [],
      region: f.region,
      monto: f.monto_disponible === null ? null : Number(f.monto_disponible),
      // Acá está la diferencia que obliga a decirlo en pantalla: el monto de una
      // compra ágil es hasta cuánto puede gastar el organismo, no cuánto espera
      // gastar. Ver `monto()` en lib/calce.ts.
      montoEsTope: true,
      ...exigencias,
    };
    const calce = calcular(compra, perfil);
    if (calce.excluida) {
      excluidas++;
      continue;
    }
    if (calce.total < filtros.minCalce) continue;

    // Una compra ágil no cruza con `agregados_licitaciones`: esos agregados van
    // por código de organismo y la API v2 solo entrega su RUT, que es otro
    // identificador. Así que no hay monto esperado ni competencia histórica, y
    // en su lugar va algo mejor para quien cotiza hoy: cuántas cotizaciones
    // lleva de verdad esta compra.
    items.push({
      tipo: "compra-agil",
      codigo: f.codigo,
      nombre: f.nombre,
      estado: glosaEstadoCA(f.estado),
      organismo: f.organismo_nombre,
      organismoCodigo: null,
      region: nombreRegion(f.region),
      comuna: null,
      montoEstimado: null,
      montoDisponible: f.monto_disponible,
      moneda: f.moneda,
      cierre: f.fecha_cierre ? f.fecha_cierre.toISOString() : null,
      publicacion: f.fecha_publicacion ? f.fecha_publicacion.toISOString() : null,
      rubros: f.rubros ?? [],
      calce: calce.total,
      partes: calce.partes,
      calzaron: calce.calzaron,
      exigencias: [
        exigencias.visitaTerreno ? "visita a terreno" : null,
        exigencias.muestras ? "muestras" : null,
        exigencias.exigeExperiencia ? "experiencia previa" : null,
      ].filter((e): e is string => e !== null),
      montoEsperado: null,
      oferentesEsperados: null,
      // Sin monto esperado ni competencia histórica, `conviene` se apoya solo en
      // el calce, igual que en una licitación de un organismo sin historia. No
      // se usa el tope disponible como si fuera monto esperado: inflaría a toda
      // la familia frente a las licitaciones, que ahí sí traen una mediana.
      conviene: calcularConviene(calce.total, null, null),
      observaciones: 0,
      cotizaciones: f.total_ofertas,
      llamado: f.llamado,
      plazoEntregaDias: f.plazo_entrega_dias,
      detallePendiente: f.detalle_en === null,
      url: null,
    });
  }

  const porOrden: Record<OrdenLista, (a: ItemLista, b: ItemLista) => number> = {
    calce: (a, b) => b.calce - a.calce,
    conviene: (a, b) => b.conviene - a.conviene,
    cierre: (a, b) => (a.cierre ?? "9999").localeCompare(b.cierre ?? "9999"),
    // El estimado de una licitación y el tope de una compra ágil se ordenan en
    // la misma columna porque es la pregunta que hace quien ordena por monto
    // ("de cuánto es esto"), pero la fila dice cuál de los dos está mirando.
    monto: (a, b) => montoDeOrden(b) - montoDeOrden(a),
    // Menos competencia primero; la compra sin dato va al final, no adelante.
    // Las dos familias miden cosas distintas —una licitación, cuántos suelen
    // ofertar; una compra ágil, cuántos ya cotizaron— y la fila lo dice, pero
    // ordenar por "contra cuántos compito" es la misma pregunta en las dos.
    competencia: (a, b) => (competenciaDeOrden(a) ?? 9999) - (competenciaDeOrden(b) ?? 9999),
  };
  // El código desempata para que dos cargas seguidas den el mismo orden.
  items.sort((a, b) => porOrden[filtros.orden](a, b) || a.codigo.localeCompare(b.codigo));

  const facetas: Facetas = {
    regiones: contar(items.filter((i) => i.region).map((i) => ({ valor: i.region!, etiqueta: i.region! }))),
    rubros: contar(items.flatMap((i) => i.rubros.map((r) => ({ valor: r, etiqueta: r })))),
    organismos: contar(
      items
        .filter((i) => i.organismoCodigo && i.organismo)
        .map((i) => ({ valor: i.organismoCodigo!, etiqueta: i.organismo! })),
    ),
    // La cuenta tiene que usar la MISMA regla que el filtro de arriba: el día
    // de cierre completo en hora de Chile, no "dentro de 24 horas". Si no,
    // la faceta diría "Cierra hoy (27)" y al elegirla saldrían cero.
    cierre: CIERRES.map((c) => {
      const tope = diaMas(diaChile(new Date()), DIAS_CIERRE[c]);
      const etiqueta = c === "hoy" ? "Cierra hoy" : c === "manana" ? "Cierra mañana" : "Cierra esta semana";
      return {
        valor: c,
        etiqueta,
        cantidad: items.filter((i) => i.cierre && diaChile(new Date(i.cierre)) <= tope).length,
      };
    }),
    calce: TRAMOS_CALCE.map((t) => ({
      valor: t.valor,
      etiqueta: t.etiqueta,
      cantidad: items.filter((i) => i.calce >= t.desde).length,
    })),
    // Esta faceta se cuenta sobre lo que se trajo, así que con el filtro puesto
    // en una familia la otra queda en cero: es la cuenta de lo que hay en la
    // lista, no una promesa de lo que aparecería al cambiar el filtro.
    tipo: TIPOS_COMPRA.map((t) => ({
      valor: t,
      etiqueta: NOMBRE_TIPO[t],
      cantidad: items.filter((i) => i.tipo === t).length,
    })),
  };

  const pagina = filtros.pagina;
  const desde = (pagina - 1) * filtros.porPagina;
  return {
    total,
    coinciden: items.length,
    pagina,
    porPagina: filtros.porPagina,
    paginas: Math.max(1, Math.ceil(items.length / filtros.porPagina)),
    truncado,
    excluidas,
    items: items.slice(desde, desde + filtros.porPagina),
    facetas,
    historial: null,
    avisos,
  };
}

/**
 * Las opciones que necesita el formulario del perfil: regiones y rubros con
 * compras. Son cuatro consultas —las dos tablas por separado—, una tras otra
 * (ver `db()` en lib/db.ts).
 */
export async function opcionesDePerfil(sql: Sql): Promise<{ regiones: Opcion[]; rubros: Opcion[] }> {
  const regionesLic = await sql<Opcion[]>`
    select region as valor, region as etiqueta, count(*)::int as cantidad
    from licitaciones where region is not null
    group by region order by region`;
  const regionesCA = await sql<Opcion[]>`
    select region as valor, region as etiqueta, count(*)::int as cantidad
    from compras_agiles where region is not null
    group by region order by region`;

  // Las dos API escriben O'Higgins distinto, así que las regiones se juntan por
  // el nombre con el que las mostramos y no por el que vino. Sin esto el
  // selector tendría dos "O'Higgins", cada uno con la mitad de la cuenta, y el
  // proveedor que eligiera el equivocado no vería la mitad de sus compras.
  const porRegion = new Map<string, Opcion>();
  for (const o of [...regionesLic, ...regionesCA]) {
    const nombre = nombreRegion(o.valor);
    if (!nombre) continue;
    const actual = porRegion.get(nombre);
    if (actual) actual.cantidad += o.cantidad;
    else porRegion.set(nombre, { valor: nombre, etiqueta: nombre, cantidad: o.cantidad });
  }
  const regiones = [...porRegion.values()].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es"));

  const rubrosLic = await sql<Opcion[]>`
    select left(codigo_producto, 2) as valor,
           mode() within group (order by trim(split_part(categoria, '/', 1))) as etiqueta,
           count(distinct codigo_licitacion)::int as cantidad
    from items
    where codigo_producto ~ '^[0-9]{2}' and categoria is not null
    group by 1 order by etiqueta`;
  // Compra Ágil no entrega el nombre de la categoría, solo el código del
  // producto, así que el rótulo sale siempre de `items`. Lo que sí suma es la
  // cuenta: un rubro con pocas licitaciones y muchas compras ágiles no tiene
  // por qué parecer vacío. Un rubro que solo aparece en Compra Ágil se queda
  // fuera del selector hasta que alguna licitación le ponga nombre; se alcanza
  // igual con las palabras del perfil, que es lo que de verdad pesa en el calce.
  const rubrosCA = await sql<{ valor: string; cantidad: number }[]>`
    select left(codigo_producto, 2) as valor, count(distinct codigo_compra)::int as cantidad
    from compras_agiles_productos
    where codigo_producto ~ '^[0-9]{2}'
    group by 1`;
  const sumaCA = new Map(rubrosCA.map((r) => [r.valor, r.cantidad]));
  const rubros = rubrosLic.map((r) => ({ ...r, cantidad: r.cantidad + (sumaCA.get(r.valor) ?? 0) }));

  return { regiones, rubros };
}
