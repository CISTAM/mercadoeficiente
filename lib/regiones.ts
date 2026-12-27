// Las regiones de Chile, y la única razón por la que este archivo existe: las
// dos API de Mercado Público no escriben sus nombres igual.
//
// La v1 (licitaciones) entrega "Región del Libertador General Bernardo
// O'Higgins" con apóstrofo recto, y la v2 (Compra Ágil) entrega el mismo
// nombre con un acento agudo suelto: "Región del Libertador General Bernardo
// O´Higgins". Comparados como texto son dos regiones distintas, así que sin
// normalizar pasa esto: el perfil de un proveedor de O'Higgins no calza con sus
// compras ágiles, y la lista muestra dos veces la misma región en las facetas,
// cada una con la mitad de la cuenta. Verificado el 2026-12-27 contra las dos
// API.
//
// No se arregla en la ingesta a propósito: las tablas guardan lo que la fuente
// dijo, y la normalización vive acá, donde se compara. Si mañana la fuente
// corrige su nombre, no hay que reprocesar nada.

export type Region = {
  /** Código oficial (CUT): 13 es la Metropolitana, igual que en la API v2. */
  codigo: number;
  /** Cómo la escribe ChileCompra en la API v1, que es la forma que mostramos. */
  nombre: string;
  /**
   * Otras formas con las que puede llegar, solo las que no coinciden con la
   * clave del nombre: el nombre corto que usa media plataforma y poco más.
   */
  alias: string[];
};

export const REGIONES: Region[] = [
  { codigo: 1, nombre: "Región de Tarapacá", alias: [] },
  { codigo: 2, nombre: "Región de Antofagasta", alias: [] },
  { codigo: 3, nombre: "Región de Atacama", alias: [] },
  { codigo: 4, nombre: "Región de Coquimbo", alias: [] },
  { codigo: 5, nombre: "Región de Valparaíso", alias: [] },
  {
    codigo: 6,
    nombre: "Región del Libertador General Bernardo O'Higgins",
    alias: ["O'Higgins", "Libertador Bernardo O'Higgins"],
  },
  { codigo: 7, nombre: "Región del Maule", alias: [] },
  { codigo: 8, nombre: "Región del Biobío", alias: [] },
  { codigo: 9, nombre: "Región de La Araucanía", alias: [] },
  { codigo: 10, nombre: "Región de Los Lagos", alias: [] },
  {
    codigo: 11,
    nombre: "Región Aysén del General Carlos Ibáñez del Campo",
    alias: ["Aysén", "Aisén"],
  },
  {
    codigo: 12,
    nombre: "Región de Magallanes y de la Antártica Chilena",
    alias: ["Magallanes", "Magallanes y Antártica Chilena"],
  },
  { codigo: 13, nombre: "Región Metropolitana de Santiago", alias: ["Metropolitana", "RM"] },
  { codigo: 14, nombre: "Región de Los Ríos", alias: [] },
  { codigo: 15, nombre: "Región de Arica y Parinacota", alias: [] },
  { codigo: 16, nombre: "Región de Ñuble", alias: [] },
];

/** Palabras que no distinguen una región de otra y que cada fuente pone o no. */
const VACIAS = new Set(["region", "regiones", "de", "del", "dela", "la", "las", "los", "el"]);

/**
 * La clave con la que se compara un nombre de región: minúsculas, sin tildes,
 * sin puntuación, sin espacios, y sin las palabras que no distinguen nada
 * ("Región", "de", "del", "La", "Los"…) cuando van al principio.
 *
 * Partir por todo lo que no es letra ni dígito es lo que zanja el caso que
 * motiva el archivo: O'Higgins, O´Higgins, O’Higgins y O`Higgins dan la misma
 * clave, porque el separador desaparece.
 *
 * Quitar las palabras vacías solo al principio es deliberado: "Magallanes y de
 * la Antártica" tiene que conservar las del medio, o dos nombres distintos
 * podrían terminar con la misma clave.
 *
 * Devuelve `""` cuando no queda nada, que es lo mismo que no saber la región.
 */
export function claveRegion(nombre: string | null | undefined): string {
  if (!nombre) return "";
  const palabras = nombre
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ñ/g, "n")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  while (palabras.length > 0 && VACIAS.has(palabras[0])) palabras.shift();
  return palabras.join("");
}

/** Clave → región, armado una vez con el nombre y todos los alias. */
const PorClave = new Map<string, Region>();
for (const region of REGIONES) {
  PorClave.set(claveRegion(region.nombre), region);
  for (const alias of region.alias) {
    const clave = claveRegion(alias);
    // El nombre manda sobre un alias: si chocaran, no se pisa lo ya puesto.
    if (clave && !PorClave.has(clave)) PorClave.set(clave, region);
  }
}

/** La región que corresponde a ese nombre, venga de la API que venga. */
export function regionPorNombre(nombre: string | null | undefined): Region | null {
  const clave = claveRegion(nombre);
  return clave ? (PorClave.get(clave) ?? null) : null;
}

/** La región de un código de la API v2 (1 a 16). */
export function regionPorCodigo(codigo: number | null | undefined): Region | null {
  return REGIONES.find((r) => r.codigo === codigo) ?? null;
}

/**
 * El nombre con el que mostramos esa región. Si no la reconocemos, devuelve lo
 * que vino, sin espacios de sobra: una región nueva o mal escrita se muestra
 * tal cual en vez de desaparecer de la lista.
 */
export function nombreRegion(nombre: string | null | undefined): string | null {
  if (!nombre) return null;
  const region = regionPorNombre(nombre);
  if (region) return region.nombre;
  const limpio = nombre.trim();
  return limpio || null;
}

/** `true` si los dos nombres hablan de la misma región, los escriba quien los escriba. */
export function mismaRegion(a: string | null | undefined, b: string | null | undefined): boolean {
  const ca = claveRegion(a);
  const cb = claveRegion(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const ra = PorClave.get(ca);
  const rb = PorClave.get(cb);
  return ra !== undefined && rb !== undefined && ra.codigo === rb.codigo;
}
