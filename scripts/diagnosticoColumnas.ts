// Mira qué trae de verdad un CSV de Datos Abiertos, sin guardarlo en disco.
//
// Nace de un error que costó caro: `win_rate_proveedores` llevaba 89.157 filas
// con `ganadas` en cero y `agregados_licitaciones` 117.541 con `adjudicado` en
// cero, porque la columna que dice si una oferta ganó se leía con los valores
// equivocados. Las pruebas pasaban: usaban un CSV inventado con los valores que
// suponíamos. Un dato en cero no se cae ni avisa, así que el único modo de
// pillarlo es mirar el archivo real.
//
// No escribe nada ni toca la base: solo lee. Corta apenas junta la muestra, así
// que no baja el archivo entero.
//
//   MUESTRA=20000 node --experimental-strip-types scripts/diagnosticoColumnas.ts licitaciones 2026 11

import { abrirTabla, descargarMes, urlMensual, type Fuente } from "../lib/datosAbiertos.ts";
import { COLUMNAS } from "../lib/agregadosLicitaciones.ts";

const [fuenteCruda = "licitaciones", anioCrudo, mesCrudo] = process.argv.slice(2);
const fuente = fuenteCruda as Fuente;
if (fuente !== "licitaciones" && fuente !== "ordenes") {
  throw new Error(`Fuente desconocida: ${fuenteCruda}. Usa licitaciones u ordenes.`);
}
const hoy = new Date();
const anio = Number(anioCrudo) || hoy.getUTCFullYear();
const mes = Number(mesCrudo) || hoy.getUTCMonth() + 1;
const MUESTRA = Number(process.env.MUESTRA) || 20_000;
/** Más allá de esto, un valor es texto libre y no vale la pena enumerarlo. */
const TOPE_DISTINTOS = 40;

console.log(`Fuente: ${urlMensual(fuente, anio, mes)}`);
console.log(`Muestra: ${MUESTRA} filas\n`);

const descarga = await descargarMes(fuente, anio, mes);
const tabla = await abrirTabla(descarga.bytes);

console.log(`ETag: ${descarga.etag ?? "sin ETag"}   Modificado: ${descarga.modificado ?? "sin fecha"}`);
console.log(`Columnas (${tabla.columnas.length}):`);
tabla.columnas.forEach((c, i) => console.log(`  ${String(i).padStart(3)} ${c}`));

// Las que el agregador necesita: se informa cuál de los nombres alternativos
// existe de verdad, porque el código acepta varios y nunca supimos cuál pegó.
console.log("\nColumnas que busca el agregador de licitaciones:");
for (const [logica, alternativas] of Object.entries(COLUMNAS)) {
  const hallada = alternativas.find((c) => c in tabla.indice);
  console.log(`  ${logica.padEnd(14)} ${hallada ?? "NO ESTÁ"}   (busca: ${alternativas.join(" | ")})`);
}

// Los valores de las columnas que deciden algo. Sin esto no se sabe si "ganó"
// se escribe "Si", "Seleccionada" o cualquier otra cosa.
const aMirar = [
  ...new Set(
    [
      ...Object.values(COLUMNAS).flatMap((a) => [...a]),
      "EsCompraAgil",
      "Estado",
      "Oferta seleccionada",
    ].filter((c) => c in tabla.indice),
  ),
];

const cuentas = new Map<string, Map<string, number>>(aMirar.map((c) => [c, new Map()]));
const vacias = new Map<string, number>(aMirar.map((c) => [c, 0]));
let filas = 0;

for await (const fila of tabla.filas) {
  filas++;
  for (const columna of aMirar) {
    const i = tabla.indice[columna]!;
    const crudo = (fila[i] ?? "").trim();
    if (crudo === "") {
      vacias.set(columna, vacias.get(columna)! + 1);
      continue;
    }
    const c = cuentas.get(columna)!;
    // Pasado el tope solo se cuenta el total: son valores libres (montos, ruts).
    if (c.size > TOPE_DISTINTOS) continue;
    c.set(crudo, (c.get(crudo) ?? 0) + 1);
  }
  if (filas >= MUESTRA) break;
}

console.log(`\nValores sobre ${filas} filas:`);
for (const columna of aMirar) {
  const c = cuentas.get(columna)!;
  const vacio = vacias.get(columna)!;
  if (c.size > TOPE_DISTINTOS) {
    console.log(`\n  ${columna}: más de ${TOPE_DISTINTOS} valores distintos (texto libre). Vacíos: ${vacio}`);
    continue;
  }
  const orden = [...c.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`\n  ${columna}: ${c.size} valores distintos. Vacíos: ${vacio}`);
  for (const [valor, n] of orden.slice(0, TOPE_DISTINTOS)) {
    console.log(`    ${String(n).padStart(7)}  ${JSON.stringify(valor)}`);
  }
}

// El veredicto, explícito: con qué valor se marcó la oferta ganadora.
const sel = cuentas.get("Oferta seleccionada");
if (sel) {
  console.log(
    `\nLa columna "Oferta seleccionada" trae: ${[...sel.keys()].map((v) => JSON.stringify(v)).join(", ") || "nada"}`,
  );
}
