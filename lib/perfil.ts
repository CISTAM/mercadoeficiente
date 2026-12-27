// Perfil local del proveedor (Fase 7, paso 1): qué vende, dónde y desde qué
// monto. Vive en el navegador, nunca en una base de datos nuestra, porque el
// proyecto es sin registro. Decisión del dueño, 2026-12-27.
//
// Este módulo no toca la red ni la base: solo valida, guarda, lee y codifica.
// Se usa igual en el servidor (para leer el perfil que llega en la URL) y en el
// navegador (para guardarlo), así que no puede depender de `window` sin
// preguntar primero.

/** Los cinco estados de una compra marcada, los mismos que usa oferente.cl. */
export const ESTADOS_MARCA = ["siguiendo", "descartada", "ofertada", "ganada", "perdida"] as const;
export type EstadoMarca = (typeof ESTADOS_MARCA)[number];

export type Marca = {
  estado: EstadoMarca;
  /** Por qué se marcó así; libre y opcional. */
  nota?: string;
  /** Cuándo se marcó, ISO 8601. */
  fecha: string;
};

export type PerfilLocal = {
  /** Qué vende, en palabras suyas. Se cruzan con el buscador de texto. */
  palabras: string[];
  /** Palabras que descartan una compra aunque calce en todo lo demás. */
  excluir: string[];
  /** Segmentos UNSPSC (dos dígitos). */
  rubros: string[];
  /** Región donde está. Texto, como lo guarda `licitaciones.region`. */
  region: string | null;
  /** Regiones a las que despacha. */
  despacho: string[];
  /** Monto mínimo que le interesa, en pesos. */
  montoMin: number | null;
  /** RUT del proveedor, solo para calcular su historial. Opcional. */
  rut: string | null;
  /** Marcas por código de compra. No viajan en el enlace para compartir. */
  marcas: Record<string, Marca>;
};

/** Clave de `localStorage`. Lleva versión: un formato nuevo no pisa el viejo. */
export const CLAVE_PERFIL = "me.perfil.v1";

export const MAXIMO_PALABRAS = 20;
export const MAXIMO_RUBROS = 20;
export const MAXIMO_DESPACHO = 16;
const LARGO_PALABRA = 60;
const LARGO_NOTA = 500;

export const PERFIL_VACIO: PerfilLocal = {
  palabras: [],
  excluir: [],
  rubros: [],
  region: null,
  despacho: [],
  montoMin: null,
  rut: null,
  marcas: {},
};

/** Copia nueva del perfil vacío: nadie debe mutar la constante de arriba. */
export function perfilVacio(): PerfilLocal {
  return { ...PERFIL_VACIO, palabras: [], excluir: [], rubros: [], despacho: [], marcas: {} };
}

// ─── RUT ───────────────────────────────────────────────────────────────────

/**
 * La forma en que se guarda un RUT en la base: sin puntos y con la K en
 * mayúscula. NO valida el dígito verificador, y esa es la diferencia con
 * `normalizarRut`: lo que viene del CSV se guarda aunque esté mal digitado,
 * porque descartarlo perdería la oferta de un proveedor real.
 *
 * Existe porque la fuente es inconsistente y eso rompió una consulta: de los
 * 89.157 RUT que había en `win_rate_proveedores`, 89.020 traían puntos y 137
 * no, y 3.585 terminaban en `k` minúscula. Como `normalizarRut` devuelve
 * `78307503-2` y la base guardaba `78.307.503-2`, el historial del perfil en
 * `/api/lista` buscaba un RUT que no existía y volvía vacío **siempre**.
 * Estuvo así desde que se escribió, tapado por el otro error: aunque hubiera
 * calzado, las victorias estaban todas en cero.
 *
 * Un valor que no parece un RUT se devuelve limpio pero entero, para que el
 * dato siga ahí y se note, en vez de desaparecer sin ruido.
 */
export function canonizarRut(valor: string): string {
  const limpio = valor.replace(/[.\s]/g, "").toUpperCase();
  const m = /^(\d{1,8})-?([\dK])$/.exec(limpio);
  return m ? `${m[1]}-${m[2]}` : limpio;
}

/**
 * Normaliza un RUT a `12345678-9` y comprueba su dígito verificador. Devuelve
 * `null` si no es un RUT, para que un error de tecleo no mande basura a la
 * consulta del historial.
 */
export function normalizarRut(valor: string): string | null {
  const limpio = valor.replace(/[.\s]/g, "").toUpperCase();
  const m = /^(\d{1,8})-?([\dK])$/.exec(limpio);
  if (!m) return null;
  const cuerpo = m[1];
  const dv = m[2];
  let suma = 0;
  let factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  const esperado = resto === 11 ? "0" : resto === 10 ? "K" : String(resto);
  return dv === esperado ? `${cuerpo}-${dv}` : null;
}

// ─── Validación ────────────────────────────────────────────────────────────

/** Texto limpio y acotado, o `null` si queda vacío. */
function texto(v: unknown, largo: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ").slice(0, largo);
  return t ? t : null;
}

/**
 * Lista de palabras limpias, sin repetir y sin distinguir mayúsculas, hasta
 * `tope`. Lo que sobra se descarta y se avisa; no se rompe nada.
 */
function palabras(v: unknown, tope: number, avisos: string[], que: string): string[] {
  const crudas = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  const vistas = new Set<string>();
  const out: string[] = [];
  for (const c of crudas) {
    const t = texto(c, LARGO_PALABRA);
    if (!t) continue;
    const clave = t.toLocaleLowerCase("es");
    if (vistas.has(clave)) continue;
    if (out.length >= tope) {
      avisos.push(`${que}: el tope es ${tope}, se dejaron fuera las demás.`);
      break;
    }
    vistas.add(clave);
    out.push(t);
  }
  return out;
}

function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/[.\s$]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function marcas(v: unknown, avisos: string[]): Record<string, Marca> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, Marca> = {};
  let descartadas = 0;
  for (const [codigo, cruda] of Object.entries(v as Record<string, unknown>)) {
    const c = texto(codigo, 40);
    if (!c || !cruda || typeof cruda !== "object") {
      descartadas++;
      continue;
    }
    const m = cruda as Record<string, unknown>;
    const estado = ESTADOS_MARCA.find((e) => e === m.estado);
    if (!estado) {
      descartadas++;
      continue;
    }
    const nota = texto(m.nota, LARGO_NOTA);
    const fecha = typeof m.fecha === "string" && !Number.isNaN(Date.parse(m.fecha)) ? m.fecha : new Date().toISOString();
    out[c] = nota ? { estado, nota, fecha } : { estado, fecha };
  }
  if (descartadas) avisos.push(`Se descartaron ${descartadas} marcas que no se entendieron.`);
  return out;
}

/**
 * Convierte cualquier cosa en un perfil usable. Nunca lanza: un perfil de otra
 * versión, a medio escribir o manipulado a mano cae al perfil vacío en vez de
 * dejar la página en blanco. Los `avisos` son para mostrárselos a la persona,
 * no para registrarlos en un log (pueden traer su RUT).
 */
export function normalizarPerfil(valor: unknown): { perfil: PerfilLocal; avisos: string[] } {
  const avisos: string[] = [];
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    return { perfil: perfilVacio(), avisos };
  }
  const v = valor as Record<string, unknown>;
  const rutCrudo = texto(v.rut, 20);
  const rut = rutCrudo ? normalizarRut(rutCrudo) : null;
  if (rutCrudo && !rut) avisos.push("El RUT no es válido, así que no se usará.");

  // Los rubros se recortan a dos dígitos ANTES de quitar repetidos: si no,
  // "72" y "7210" entran como dos rubros y terminan siendo el mismo.
  const rubros = palabras(
    (Array.isArray(v.rubros) ? v.rubros : typeof v.rubros === "string" ? v.rubros.split(",") : []).map((r) =>
      String(r).replace(/\D/g, "").slice(0, 2),
    ),
    MAXIMO_RUBROS,
    avisos,
    "Rubros",
  ).filter((r) => /^\d{2}$/.test(r));

  return {
    perfil: {
      palabras: palabras(v.palabras, MAXIMO_PALABRAS, avisos, "Palabras"),
      excluir: palabras(v.excluir, MAXIMO_PALABRAS, avisos, "Palabras a excluir"),
      rubros,
      region: texto(v.region, 80),
      despacho: palabras(v.despacho, MAXIMO_DESPACHO, avisos, "Regiones de despacho"),
      montoMin: numero(v.montoMin),
      rut,
      marcas: marcas(v.marcas, avisos),
    },
    avisos,
  };
}

/** `true` si el perfil no dice nada todavía y la lista no se puede armar. */
export function perfilVacioDeVerdad(p: PerfilLocal): boolean {
  return p.palabras.length === 0 && p.rubros.length === 0 && !p.region && p.montoMin === null;
}

// ─── localStorage ──────────────────────────────────────────────────────────

/**
 * Lee el perfil guardado. Devuelve el vacío si no hay, si está roto o si el
 * navegador no deja usar `localStorage` (modo privado, cookies bloqueadas).
 */
export function leerPerfil(): PerfilLocal {
  try {
    const crudo = globalThis.localStorage?.getItem(CLAVE_PERFIL);
    if (!crudo) return perfilVacio();
    return normalizarPerfil(JSON.parse(crudo)).perfil;
  } catch {
    return perfilVacio();
  }
}

/** Guarda el perfil. Devuelve `false` si el navegador no lo permitió. */
export function guardarPerfil(p: PerfilLocal): boolean {
  try {
    globalThis.localStorage?.setItem(CLAVE_PERFIL, JSON.stringify(p));
    return Boolean(globalThis.localStorage);
  } catch {
    return false;
  }
}

export function borrarPerfil(): void {
  try {
    globalThis.localStorage?.removeItem(CLAVE_PERFIL);
  } catch {
    // Si no se puede borrar, no hay nada que hacer ni nada que avisar.
  }
}

// ─── Enlace permanente ─────────────────────────────────────────────────────

function aBase64Url(texto: string): string {
  const bytes = new TextEncoder().encode(texto);
  let binario = "";
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function deBase64Url(s: string): string {
  const base = s.replace(/-/g, "+").replace(/_/g, "/");
  const binario = atob(base.padEnd(Math.ceil(base.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Codifica el perfil para llevarlo en la URL: así se comparte o se guarda como
 * favorito sin cuenta. Quedan fuera a propósito dos cosas:
 *
 * - **Las marcas**, porque son notas privadas sobre en qué se está ofertando y
 *   no tienen por qué viajar en un enlace que se pega en un chat.
 * - **El RUT**, por la misma regla que explica `aParametros`: no va en una URL.
 *   El enlace dice qué vendes, no quién eres. Para llevarse el RUT a otro
 *   equipo está la exportación a JSON, que es un archivo y no pasa por el
 *   registro de peticiones de nadie.
 */
export function aEnlace(p: PerfilLocal): string {
  const { marcas: _sinMarcas, rut: _sinRut, ...resto } = p;
  return aBase64Url(JSON.stringify(resto));
}

/** Lee un perfil desde el enlace. Si no se entiende, devuelve el vacío. */
export function desdeEnlace(s: string): { perfil: PerfilLocal; avisos: string[] } {
  try {
    return normalizarPerfil(JSON.parse(deBase64Url(s)));
  } catch {
    return { perfil: perfilVacio(), avisos: ["El enlace del perfil no se pudo leer."] };
  }
}

// ─── Parámetros de consulta ────────────────────────────────────────────────

/** Cabecera por la que viaja el RUT. Ver `cabecerasDePerfil`. */
export const CABECERA_RUT = "X-Rut-Proveedor";

/**
 * El perfil como parámetros de `GET /api/lista`.
 *
 * **El RUT no va acá, y las marcas tampoco.** Las marcas porque el servidor no
 * las necesita ni tiene por qué verlas. El RUT porque un parámetro de consulta
 * termina escrito en el registro de peticiones de la plataforma —Vercel guarda
 * la ruta completa con su cadena de consulta— y ese registro no se puede
 * recortar desde nuestro código: cuando un middleware nuestro corre, la URL ya
 * quedó anotada. El plan decía que el middleware lo recortara; no alcanza, así
 * que el RUT viaja en una cabecera, que no entra en ese registro.
 */
export function aParametros(p: PerfilLocal): URLSearchParams {
  const q = new URLSearchParams();
  for (const palabra of p.palabras) q.append("palabra", palabra);
  for (const palabra of p.excluir) q.append("excluir", palabra);
  for (const r of p.rubros) q.append("rubro", r);
  for (const d of p.despacho) q.append("despacho", d);
  if (p.region) q.set("region", p.region);
  if (p.montoMin !== null) q.set("montoMin", String(p.montoMin));
  return q;
}

/**
 * Las cabeceras con que se pide la lista: el RUT, cuando hay uno válido. Va
 * aparte de los parámetros por la razón explicada en `aParametros`.
 */
export function cabecerasDePerfil(p: PerfilLocal): Record<string, string> {
  return p.rut ? { [CABECERA_RUT]: p.rut } : {};
}

/**
 * El camino de vuelta: los parámetros de la consulta a perfil. El `rut` nunca se
 * lee de la URL (ver `aParametros`); llega aparte, desde la cabecera, y el
 * endpoint lo pasa en `rut`.
 */
export function desdeParametros(q: URLSearchParams, rut?: string | null): { perfil: PerfilLocal; avisos: string[] } {
  return normalizarPerfil({
    palabras: q.getAll("palabra"),
    excluir: q.getAll("excluir"),
    rubros: q.getAll("rubro"),
    despacho: q.getAll("despacho"),
    region: q.get("region"),
    montoMin: q.get("montoMin"),
    rut: rut ?? null,
  });
}

// ─── Archivo JSON ──────────────────────────────────────────────────────────

/**
 * El sobre del archivo exportado. Lleva nombre y versión propios porque un
 * archivo suelto no trae contexto: sin esto, cualquier `.json` que la persona
 * elija por error se leería como un perfil y, al no entenderse, dejaría uno
 * vacío encima del suyo. Con el sobre, lo que no es nuestro se rechaza diciendo
 * qué es.
 */
export const FORMATO_ARCHIVO = "mercadoeficiente.perfil";
export const VERSION_ARCHIVO = 1;

/**
 * Tope de lo que se acepta leer, en bytes. El perfil son unos cientos de bytes
 * y las marcas, en el peor caso realista, unas decenas de kilobytes; 1 MiB deja
 * sitio de sobra y evita que elegir un archivo equivocado —un volcado de datos,
 * un video renombrado— congele la pestaña al parsearlo.
 */
export const TOPE_ARCHIVO = 1024 * 1024;

export type Archivo = {
  formato: typeof FORMATO_ARCHIVO;
  version: number;
  exportado: string;
  perfil: PerfilLocal;
};

/**
 * El perfil como texto de un archivo `.json`.
 *
 * Acá **sí** van el RUT y las marcas, al revés que en el enlace para compartir:
 * el archivo es la copia completa que la persona se lleva a otro equipo, no
 * algo que se pega en un chat. Queda indentado a propósito, para que se pueda
 * abrir y leer antes de importarlo en otra parte.
 */
export function aArchivo(p: PerfilLocal, ahora: Date = new Date()): string {
  const archivo: Archivo = {
    formato: FORMATO_ARCHIVO,
    version: VERSION_ARCHIVO,
    exportado: ahora.toISOString(),
    perfil: p,
  };
  return `${JSON.stringify(archivo, null, 2)}\n`;
}

/** Nombre sugerido del archivo, con la fecha para distinguir dos respaldos. */
export function nombreDeArchivo(ahora: Date = new Date()): string {
  return `mercadoeficiente-perfil-${ahora.toISOString().slice(0, 10)}.json`;
}

/**
 * Lee un archivo exportado. Nunca lanza, y **nunca devuelve un perfil a medias**:
 * o entiende el archivo y devuelve el perfil, o devuelve `error` con una frase
 * que explica qué pasó y `perfil` en `null`. Esa distinción es la que permite
 * que la pantalla no pise nada cuando el archivo no sirve: sin un perfil que
 * ofrecer, no hay nada que confirmar.
 *
 * El contenido viene de un archivo que eligió la persona, así que se trata como
 * dato ajeno: pasa entero por `normalizarPerfil`, igual que el enlace.
 */
export function desdeArchivo(texto: string): { perfil: PerfilLocal | null; avisos: string[]; error: string | null } {
  const fuera = (error: string) => ({ perfil: null, avisos: [] as string[], error });
  if (texto.length > TOPE_ARCHIVO) {
    return fuera(`El archivo pesa más de ${Math.round(TOPE_ARCHIVO / 1024)} KB, así que no es un perfil nuestro.`);
  }
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto);
  } catch {
    return fuera("El archivo no es un JSON válido. ¿Es el que exportaste desde esta página?");
  }
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) {
    return fuera("El archivo no tiene la forma de un perfil exportado.");
  }
  const v = crudo as Record<string, unknown>;
  if (v.formato !== FORMATO_ARCHIVO) {
    return fuera(`El archivo no es un perfil de Mercado Eficiente: le falta "formato": "${FORMATO_ARCHIVO}".`);
  }
  const version = typeof v.version === "number" ? v.version : 0;
  if (version > VERSION_ARCHIVO) {
    return fuera(
      `El archivo viene de una versión más nueva (${version}) de la que este sitio sabe leer (${VERSION_ARCHIVO}). Actualiza la página e inténtalo de nuevo.`,
    );
  }
  const { perfil, avisos } = normalizarPerfil(v.perfil);
  if (perfilVacioDeVerdad(perfil) && Object.keys(perfil.marcas).length === 0) {
    return fuera("El archivo se entiende, pero el perfil que trae está vacío: no hay nada que importar.");
  }
  return { perfil, avisos, error: null };
}

/**
 * Resumen de un perfil en una frase, para mostrar qué se va a reemplazar y por
 * qué cosa antes de tocar nada. Sin esto, "¿Confirmas?" no informa de nada.
 */
export function resumenDePerfil(p: PerfilLocal): string {
  const partes: string[] = [];
  const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
  if (p.palabras.length) partes.push(plural(p.palabras.length, "palabra", "palabras"));
  if (p.excluir.length) partes.push(`${plural(p.excluir.length, "palabra", "palabras")} a excluir`);
  if (p.rubros.length) partes.push(plural(p.rubros.length, "rubro", "rubros"));
  if (p.region) partes.push(`región ${p.region}`);
  if (p.despacho.length) partes.push(`${plural(p.despacho.length, "región", "regiones")} de despacho`);
  if (p.montoMin !== null) partes.push(`desde $${p.montoMin.toLocaleString("es-CL")}`);
  partes.push(p.rut ? `RUT ${p.rut}` : "sin RUT");
  const marcas = Object.keys(p.marcas).length;
  if (marcas) partes.push(plural(marcas, "compra marcada", "compras marcadas"));
  return partes.length ? partes.join(", ") : "nada todavía";
}
