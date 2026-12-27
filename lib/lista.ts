// "Mi lista de hoy" (Fase 7, paso 3): la consulta que cruza el perfil local con
// las compras abiertas y devuelve los ítems con su calce, las facetas contadas
// y el historial del proveedor.
//
// Es la réplica de `GET /api/v1/company/opportunities` de oferente.cl, con dos
// diferencias deliberadas: no hay cuenta (el perfil llega en la consulta) y
// cada número viene con su porqué, así que el calce se puede auditar en
// pantalla en vez de creerle.
import { calcular, conviene as calcularConviene, type AporteParte, type CompraParaCalce } from "./calce.ts";
import type { Sql } from "./db.ts";
import { diaChile, ZONA_CHILE } from "./fechas.ts";
import type { PerfilLocal } from "./perfil.ts";
import { MINIMO_OBSERVACIONES } from "./producto.ts";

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

export type FiltrosLista = {
  /** Palabra suelta de esta búsqueda, aparte de las del perfil. */
  q?: string;
  cierre?: Cierre;
  estado: EstadoLista;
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
  rubros: string[];
  /** Historia del organismo en los productos de esta compra. */
  ofertas: number;
  licitaciones_historicas: number;
  adjudicado: string | null;
};

export type ItemLista = {
  codigo: string;
  nombre: string;
  estado: string | null;
  organismo: string | null;
  organismoCodigo: string | null;
  region: string | null;
  comuna: string | null;
  /** Texto, no número: `numeric` de Postgres no cabe en un `double`. */
  montoEstimado: string | null;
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
  url: string;
};

export type Opcion = { valor: string; etiqueta: string; cantidad: number };

export type Facetas = {
  regiones: Opcion[];
  rubros: Opcion[];
  organismos: Opcion[];
  cierre: Opcion[];
  calce: Opcion[];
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

  const crudas = await sql<FilaCruda[]>`
    select l.codigo, l.nombre, l.descripcion, l.estado, l.organismo_codigo, l.organismo_nombre,
           l.region, l.comuna, l.monto_estimado::text as monto_estimado, l.moneda,
           l.fecha_publicacion, l.fecha_cierre,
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
    limit ${TOPE_CANDIDATOS}`;

  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from licitaciones l ${where}`;

  const truncado = crudas.length >= TOPE_CANDIDATOS && total > crudas.length;
  if (truncado) {
    avisos.push(
      `Hay ${total.toLocaleString("es-CL")} compras que pasan tus filtros y se puntuaron las ${TOPE_CANDIDATOS.toLocaleString("es-CL")} que cierran antes. Afina tus palabras o filtra por cierre para no dejar nada fuera.`,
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
      montoEstimado: f.monto_estimado === null ? null : Number(f.monto_estimado),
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
      codigo: f.codigo,
      nombre: f.nombre,
      estado: f.estado,
      organismo: f.organismo_nombre,
      organismoCodigo: f.organismo_codigo,
      region: f.region,
      comuna: f.comuna,
      montoEstimado: f.monto_estimado,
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
      url: `${origen}/licitacion/${encodeURIComponent(f.codigo)}`,
    });
  }

  const porOrden: Record<OrdenLista, (a: ItemLista, b: ItemLista) => number> = {
    calce: (a, b) => b.calce - a.calce,
    conviene: (a, b) => b.conviene - a.conviene,
    cierre: (a, b) => (a.cierre ?? "9999").localeCompare(b.cierre ?? "9999"),
    monto: (a, b) => Number(b.montoEstimado ?? 0) - Number(a.montoEstimado ?? 0),
    // Menos competencia primero; la compra sin dato va al final, no adelante.
    competencia: (a, b) => (a.oferentesEsperados ?? 9999) - (b.oferentesEsperados ?? 9999),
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
 * compras. Son dos consultas, una tras otra (ver `db()` en lib/db.ts).
 */
export async function opcionesDePerfil(sql: Sql): Promise<{ regiones: Opcion[]; rubros: Opcion[] }> {
  const regiones = await sql<Opcion[]>`
    select region as valor, region as etiqueta, count(*)::int as cantidad
    from licitaciones where region is not null
    group by region order by region`;
  const rubros = await sql<Opcion[]>`
    select left(codigo_producto, 2) as valor,
           mode() within group (order by trim(split_part(categoria, '/', 1))) as etiqueta,
           count(distinct codigo_licitacion)::int as cantidad
    from items
    where codigo_producto ~ '^[0-9]{2}' and categoria is not null
    group by 1 order by etiqueta`;
  return { regiones, rubros };
}
