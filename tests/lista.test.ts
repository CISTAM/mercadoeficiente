// Pruebas de la parte pura de "Mi lista de hoy" (Fase 7, paso 3): la lectura de
// los parámetros y las reglas de texto. Lo que toca la base está en db.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ESTADOS_CA } from "../lib/compraAgil.ts";
import {
  CIERRES,
  consultaDePalabras,
  exigenciasDelTexto,
  filtrosDeLista,
  FILTROS_POR_DEFECTO,
  glosaEstadoCA,
  GLOSA_ESTADO_CA,
  ORDENES_LISTA,
  TIPOS_FILTRO,
  TOPE_POR_PAGINA,
} from "../lib/lista.ts";

const parametros = (s: string) => new URLSearchParams(s);

test("sin parámetros se usan los valores por defecto y no hay errores", () => {
  const { filtros, errores } = filtrosDeLista(parametros(""));
  assert.deepEqual(errores, []);
  assert.deepEqual(filtros, FILTROS_POR_DEFECTO);
  assert.equal(filtros.orden, "calce", "por defecto manda el calce, que es el punto de la pantalla");
});

test("los parámetros válidos se leen tal cual", () => {
  const { filtros, errores } = filtrosDeLista(
    parametros("q=aseo&cierre=semana&estado=todas&tipo=compra-agil&minCalce=60&orden=conviene&pagina=3&porPagina=50"),
  );
  assert.deepEqual(errores, []);
  assert.deepEqual(filtros, {
    q: "aseo",
    cierre: "semana",
    estado: "todas",
    tipo: "compra-agil",
    minCalce: 60,
    orden: "conviene",
    pagina: 3,
    porPagina: 50,
  });
});

test("todos los órdenes y los cierres declarados se aceptan", () => {
  for (const orden of ORDENES_LISTA) {
    assert.deepEqual(filtrosDeLista(parametros(`orden=${orden}`)).errores, [], orden);
  }
  for (const cierre of CIERRES) {
    assert.deepEqual(filtrosDeLista(parametros(`cierre=${cierre}`)).errores, [], cierre);
  }
});

test("los tres valores de tipo se aceptan y el inventado es error", () => {
  for (const tipo of TIPOS_FILTRO) {
    const { filtros, errores } = filtrosDeLista(parametros(`tipo=${tipo}`));
    assert.deepEqual(errores, [], tipo);
    assert.equal(filtros.tipo, tipo);
  }
  // "agil" sin acento ni guion es el error fácil de cometer a mano: tiene que
  // decirlo, no devolver la lista entera como si no se hubiera pedido nada.
  const { errores } = filtrosDeLista(parametros("tipo=agil"));
  assert.equal(errores.length, 1);
  assert.equal(errores[0].parametro, "tipo");
  assert.match(errores[0].esperado, /compra-agil/);
});

test("por defecto vienen las dos familias", () => {
  assert.equal(FILTROS_POR_DEFECTO.tipo, "todas", "la gracia de la pantalla es ver las dos juntas");
});

test("un valor inventado vuelve como error, con su nombre y lo que se esperaba", () => {
  const { errores } = filtrosDeLista(parametros("orden=precio&cierre=ayer&estado=cerradas"));
  assert.deepEqual(
    errores.map((e) => e.parametro),
    ["cierre", "estado", "orden"],
  );
  const orden = errores.find((e) => e.parametro === "orden");
  assert.equal(orden?.valor, "precio");
  assert.match(orden?.esperado ?? "", /calce/);
});

test("los números fuera de rango son error y no se recortan en silencio", () => {
  for (const malo of ["minCalce=101", "minCalce=-1", "minCalce=50.5", "minCalce=mucho"]) {
    assert.equal(filtrosDeLista(parametros(malo)).errores.length, 1, malo);
  }
  for (const malo of ["pagina=0", "pagina=501", "pagina=dos"]) {
    assert.equal(filtrosDeLista(parametros(malo)).errores.length, 1, malo);
  }
  // El tope de porPagina es el mismo que declara oferente.cl en su `per_page`.
  assert.equal(filtrosDeLista(parametros(`porPagina=${TOPE_POR_PAGINA}`)).errores.length, 0);
  assert.equal(filtrosDeLista(parametros(`porPagina=${TOPE_POR_PAGINA + 1}`)).errores.length, 1);
  assert.equal(filtrosDeLista(parametros("porPagina=0")).errores.length, 1);
});

test("un parámetro que no conocemos se ignora sin romper nada", () => {
  // Una URL compartida arrastra cosas como utm_source; eso no es culpa de nadie.
  const { filtros, errores } = filtrosDeLista(parametros("utm_source=whatsapp&fbclid=abc&palabra=aseo"));
  assert.deepEqual(errores, []);
  assert.deepEqual(filtros, FILTROS_POR_DEFECTO);
});

test("todo estado de Compra Ágil tiene cómo escribirse en pantalla", () => {
  // `lib/lista.ts` no importa `lib/compraAgil.ts` para no arrastrar un módulo de
  // servidor al navegador, así que esta prueba es la que mantiene las dos
  // listas en paz: si la API suma un estado, acá se nota antes que en pantalla.
  for (const estado of ESTADOS_CA) {
    assert.ok(GLOSA_ESTADO_CA[estado], `falta la glosa de ${estado}`);
  }
  assert.deepEqual(Object.keys(GLOSA_ESTADO_CA).sort(), [...ESTADOS_CA].sort());
  // La v1 entrega "Publicada" y la v2 "publicada": tienen que verse igual, o la
  // etiqueta verde de "se puede ofertar" solo se pintaría en una de las dos.
  assert.equal(glosaEstadoCA("publicada"), "Publicada");
  assert.equal(glosaEstadoCA("proveedor_seleccionado"), "Proveedor seleccionado");
  // Un estado nuevo se muestra tal cual, en vez de desaparecer de la fila.
  assert.equal(glosaEstadoCA("oc_emitida"), "oc_emitida");
  assert.equal(glosaEstadoCA(null), null);
});

test("consultaDePalabras arma un OR de frases para websearch_to_tsquery", () => {
  assert.equal(consultaDePalabras(["áreas verdes", "poda"]), '"áreas verdes" or "poda"');
  assert.equal(consultaDePalabras([]), null);
  assert.equal(consultaDePalabras(["   "]), null);
  // Las comillas de la persona no pueden romper la consulta: se cambian por
  // espacio y el sobrante se junta, así que queda una sola frase bien cerrada.
  assert.equal(consultaDePalabras(['aseo "integral"']), '"aseo integral"');
});

test("consultaDePalabras no deja comillas sueltas adentro", () => {
  const q = consultaDePalabras(['aseo "integral"', "poda"]);
  assert.ok(q !== null);
  // Cada palabra queda envuelta en un solo par de comillas.
  assert.equal((q!.match(/"/g) ?? []).length, 4, q!);
});

test("exigenciasDelTexto detecta lo que encarece ofertar", () => {
  const visita = exigenciasDelTexto("Se exige visita a terreno obligatoria antes de ofertar");
  assert.equal(visita.visitaTerreno, true);
  assert.equal(exigenciasDelTexto("Habrá visita en terreno el día 3").visitaTerreno, true);
  assert.equal(exigenciasDelTexto("VISITA TÉCNICA al recinto").visitaTerreno, true, "sin tildes y en mayúsculas igual");

  assert.equal(exigenciasDelTexto("El oferente debe presentar muestras del producto").muestras, true);
  assert.equal(exigenciasDelTexto("Entrega de muestras en oficina de partes").muestras, true);

  assert.equal(exigenciasDelTexto("Se requiere experiencia mínima de 3 años").exigeExperiencia, true);
  assert.equal(exigenciasDelTexto("experiencia comprobable en obras similares").exigeExperiencia, true);
});

test("exigenciasDelTexto no inventa exigencias", () => {
  const nada = exigenciasDelTexto("Adquisición de artículos de aseo para el municipio");
  assert.deepEqual(nada, { visitaTerreno: false, muestras: false, exigeExperiencia: false });
  // "muestras" suelta no basta: tiene que estar el verbo o el adjetivo.
  assert.equal(exigenciasDelTexto("El informe muestras los resultados").muestras, false);
  assert.equal(exigenciasDelTexto("Visita guiada al museo municipal").visitaTerreno, false);
  assert.equal(exigenciasDelTexto("Programa de experiencia turística").exigeExperiencia, false);
});
