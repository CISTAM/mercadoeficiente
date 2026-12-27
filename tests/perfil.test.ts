import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aArchivo,
  aEnlace,
  aParametros,
  CABECERA_RUT,
  cabecerasDePerfil,
  desdeArchivo,
  desdeEnlace,
  desdeParametros,
  FORMATO_ARCHIVO,
  MAXIMO_PALABRAS,
  normalizarPerfil,
  nombreDeArchivo,
  normalizarRut,
  perfilVacio,
  perfilVacioDeVerdad,
  resumenDePerfil,
  TOPE_ARCHIVO,
  VERSION_ARCHIVO,
  type PerfilLocal,
} from "../lib/perfil.ts";

const completo: PerfilLocal = {
  palabras: ["áreas verdes", "poda"],
  excluir: ["demolición"],
  rubros: ["70", "72"],
  region: "Región Metropolitana de Santiago",
  despacho: ["Región de Valparaíso"],
  montoMin: 500000,
  rut: "76086428-5",
  marcas: { "4547-54-LR24": { estado: "siguiendo", nota: "cotizar el lunes", fecha: "2026-12-27T12:00:00.000Z" } },
};

test("normalizarRut: acepta puntos y guion, valida el dígito y rechaza lo que no es RUT", () => {
  assert.equal(normalizarRut("76.086.428-5"), "76086428-5");
  assert.equal(normalizarRut("760864285"), "76086428-5");
  assert.equal(normalizarRut(" 76086428-5 "), "76086428-5");
  // Dígito verificador K, el caso que se escapa del 0 al 9. Se acepta minúscula.
  assert.equal(normalizarRut("12345670-k"), "12345670-K");
  assert.equal(normalizarRut("12345670-K"), "12345670-K");
  // Dígito verificador 9 y RUT corto, los dos bordes del cálculo.
  assert.equal(normalizarRut("99999999-9"), "99999999-9");
  assert.equal(normalizarRut("1-9"), "1-9");
  assert.equal(normalizarRut("76086428-4"), null, "dígito verificador equivocado");
  assert.equal(normalizarRut("12345670-9"), null, "donde corresponde K no vale un dígito");
  assert.equal(normalizarRut("no soy un rut"), null);
  assert.equal(normalizarRut("123456789-5"), null, "nueve dígitos no es un RUT");
  assert.equal(normalizarRut(""), null);
});

test("un perfil inválido o de otra versión no rompe nada: cae al perfil vacío", () => {
  // Un texto suelto o una lista sí son basura como perfil; en cambio
  // `{ palabras: "aseo, poda" }` es válido y se prueba más abajo.
  for (const basura of [null, undefined, 0, "", "texto", [], [1, 2], true, { palabras: 7 }]) {
    const { perfil } = normalizarPerfil(basura);
    assert.deepEqual(perfil.palabras, [], `falló con ${JSON.stringify(basura)}`);
    assert.deepEqual(perfil.marcas, {});
    assert.equal(perfil.rut, null);
  }
  // Un perfil de un formato futuro: se rescata lo que se entiende y nada más.
  const { perfil } = normalizarPerfil({ v: 9, palabras: ["aseo"], loQueVenga: { x: 1 } });
  assert.deepEqual(perfil.palabras, ["aseo"]);
});

test("palabras: se recortan, no se repiten y el tope es 20", () => {
  const veintiuna = Array.from({ length: 21 }, (_, i) => `palabra${i}`);
  const { perfil, avisos } = normalizarPerfil({ palabras: veintiuna });
  assert.equal(perfil.palabras.length, MAXIMO_PALABRAS);
  assert.equal(perfil.palabras.at(-1), "palabra19");
  assert.match(avisos.join(" "), /tope es 20/);

  // Mayúsculas y espacios no crean duplicados.
  const { perfil: p2 } = normalizarPerfil({ palabras: ["  Aseo  ", "aseo", "ASEO", "", "   "] });
  assert.deepEqual(p2.palabras, ["Aseo"]);

  // Una lista separada por comas también sirve, porque es lo que escribe la gente.
  const { perfil: p3 } = normalizarPerfil({ palabras: "aseo, poda , " });
  assert.deepEqual(p3.palabras, ["aseo", "poda"]);
});

test("rubros: solo dos dígitos; montoMin: solo números y no negativos", () => {
  const { perfil } = normalizarPerfil({ rubros: ["72", "7210", "ab", "9"], montoMin: "1.500.000" });
  assert.deepEqual(perfil.rubros, ["72"]);
  assert.equal(perfil.montoMin, 1500000);
  assert.equal(normalizarPerfil({ montoMin: -5 }).perfil.montoMin, null);
  assert.equal(normalizarPerfil({ montoMin: "mucho" }).perfil.montoMin, null);
});

test("un RUT mal escrito se descarta y se avisa, en vez de mandarlo a la consulta", () => {
  const { perfil, avisos } = normalizarPerfil({ rut: "76086428-9" });
  assert.equal(perfil.rut, null);
  assert.match(avisos.join(" "), /RUT no es válido/);
});

test("marcas: se guardan las de estado conocido y se descartan las demás", () => {
  const { perfil, avisos } = normalizarPerfil({
    marcas: {
      "1-1-LE26": { estado: "ganada", fecha: "2026-12-01T00:00:00.000Z" },
      "2-2-LE26": { estado: "inventado" },
      "3-3-LE26": "no soy un objeto",
    },
  });
  assert.deepEqual(Object.keys(perfil.marcas), ["1-1-LE26"]);
  assert.equal(perfil.marcas["1-1-LE26"].estado, "ganada");
  assert.match(avisos.join(" "), /descartaron 2 marcas/);

  // Sin fecha usable se pone la de ahora, no se pierde la marca.
  const { perfil: p2 } = normalizarPerfil({ marcas: { "4-4-LE26": { estado: "ofertada", fecha: "ayer" } } });
  assert.ok(!Number.isNaN(Date.parse(p2.marcas["4-4-LE26"].fecha)));
});

test("codificar y decodificar el enlace devuelve el mismo perfil, sin las marcas ni el RUT", () => {
  const { perfil } = desdeEnlace(aEnlace(completo));
  const { marcas, rut, ...compartible } = completo;
  assert.deepEqual({ ...perfil, marcas: undefined, rut: undefined }, { ...compartible, marcas: undefined, rut: undefined });
  assert.deepEqual(perfil.marcas, {}, "las marcas no viajan en el enlace");
  // Ni las marcas ni el RUT entran en una URL: un enlace que se pega en un chat
  // termina escrito en el registro de peticiones de la plataforma.
  assert.equal(perfil.rut, null, "el RUT no viaja en el enlace");
  // Las tildes y la ñ sobreviven la vuelta completa.
  assert.deepEqual(perfil.palabras, ["áreas verdes", "poda"]);
});

test("un enlace roto no rompe la página", () => {
  for (const malo of ["", "???", "no-es-base64", aEnlace(completo).slice(0, 5)]) {
    const { perfil } = desdeEnlace(malo);
    assert.ok(perfilVacioDeVerdad(perfil), `falló con ${malo}`);
  }
});

test("el perfil va y vuelve por los parámetros de consulta, y el RUT va por la cabecera", () => {
  const q = aParametros(completo);
  assert.deepEqual(q.getAll("palabra"), ["áreas verdes", "poda"]);
  assert.deepEqual(q.getAll("excluir"), ["demolición"]);
  assert.equal(q.get("montoMin"), "500000");
  assert.equal(q.has("marcas"), false, "las marcas no se mandan al servidor");
  // El RUT no va en la URL: la plataforma registra la ruta con su cadena de
  // consulta antes de que corra código nuestro, así que ahí no se puede borrar.
  assert.equal(q.has("rut"), false, "el RUT no va en los parámetros");
  assert.deepEqual(cabecerasDePerfil(completo), { [CABECERA_RUT]: "76086428-5" });
  assert.deepEqual(cabecerasDePerfil(perfilVacio()), {}, "sin RUT no se manda la cabecera");

  const { perfil } = desdeParametros(q, completo.rut);
  assert.deepEqual(perfil.palabras, completo.palabras);
  assert.deepEqual(perfil.rubros, completo.rubros);
  assert.equal(perfil.region, completo.region);
  assert.equal(perfil.montoMin, completo.montoMin);
  assert.equal(perfil.rut, completo.rut);

  // Un `rut` metido a mano en la URL se ignora: no es por ahí.
  const conRut = new URLSearchParams(q);
  conRut.set("rut", "76086428-5");
  assert.equal(desdeParametros(conRut).perfil.rut, null);
});

test("perfilVacioDeVerdad distingue el perfil sin llenar del que ya dice algo", () => {
  assert.equal(perfilVacioDeVerdad(perfilVacio()), true);
  assert.equal(perfilVacioDeVerdad({ ...perfilVacio(), palabras: ["aseo"] }), false);
  assert.equal(perfilVacioDeVerdad({ ...perfilVacio(), montoMin: 0 }), false);
  // Solo marcas no alcanza: sin palabras ni rubros no hay lista que armar.
  assert.equal(
    perfilVacioDeVerdad({ ...perfilVacio(), marcas: { "1-1-LE26": { estado: "siguiendo", fecha: "2026-12-27" } } }),
    true,
  );
});

test("el archivo exportado va y vuelve igual, con el RUT y las marcas dentro", () => {
  const texto = aArchivo(completo, new Date("2026-12-27T15:30:00.000Z"));
  // Lo que el enlace deja fuera, el archivo lo lleva: es la copia completa.
  assert.match(texto, /76086428-5/);
  assert.match(texto, /4547-54-LR24/);
  const { perfil, error } = desdeArchivo(texto);
  assert.equal(error, null);
  assert.deepEqual(perfil, completo);
  // El sobre queda a la vista para quien abra el archivo en un editor.
  const sobre = JSON.parse(texto) as Record<string, unknown>;
  assert.equal(sobre.formato, FORMATO_ARCHIVO);
  assert.equal(sobre.version, VERSION_ARCHIVO);
  assert.equal(sobre.exportado, "2026-12-27T15:30:00.000Z");
  assert.equal(nombreDeArchivo(new Date("2026-12-27T15:30:00.000Z")), "mercadoeficiente-perfil-2026-12-27.json");
});

test("un archivo que no es nuestro se rechaza con su razón y sin perfil que importar", () => {
  // La invariante que protege al perfil guardado: si no hay perfil, la pantalla
  // no tiene nada que ofrecer y por lo tanto no puede pisar nada.
  for (const [entrada, razon] of [
    ["", "texto vacío"],
    ["no soy json", "no parsea"],
    ["[]", "un arreglo no es un sobre"],
    ["null", "null no es un objeto"],
    ['{"palabras":["aseo"]}', "un perfil suelto, sin sobre"],
    ['{"formato":"otra.cosa","version":1,"perfil":{"palabras":["aseo"]}}', "otro formato"],
  ] as const) {
    const r = desdeArchivo(entrada);
    assert.equal(r.perfil, null, razon);
    assert.ok(r.error && r.error.length > 10, `${razon}: debe explicar qué pasó`);
  }
});

test("un archivo de una versión más nueva se rechaza en vez de adivinar", () => {
  const futuro = JSON.stringify({ formato: FORMATO_ARCHIVO, version: VERSION_ARCHIVO + 1, perfil: completo });
  const r = desdeArchivo(futuro);
  assert.equal(r.perfil, null);
  assert.match(r.error ?? "", new RegExp(String(VERSION_ARCHIVO + 1)));
  // Una versión más vieja sí se lee: el formato solo creció.
  const viejo = JSON.stringify({ formato: FORMATO_ARCHIVO, version: 0, perfil: completo });
  assert.equal(desdeArchivo(viejo).error, null);
});

test("un archivo enorme se rechaza antes de parsearlo", () => {
  const gordo = `{"formato":"${FORMATO_ARCHIVO}","version":1,"relleno":"${"x".repeat(TOPE_ARCHIVO)}"}`;
  const r = desdeArchivo(gordo);
  assert.equal(r.perfil, null);
  assert.match(r.error ?? "", /pesa más/);
});

test("un archivo con perfil vacío no se importa: no hay nada que reemplazar", () => {
  const vacio = aArchivo(perfilVacio());
  const r = desdeArchivo(vacio);
  assert.equal(r.perfil, null);
  assert.match(r.error ?? "", /vac/);
  // Pero un perfil que solo trae marcas sí vale: son el trabajo de semanas.
  const soloMarcas = aArchivo({ ...perfilVacio(), marcas: completo.marcas });
  const conMarcas = desdeArchivo(soloMarcas);
  assert.equal(conMarcas.error, null);
  assert.deepEqual(conMarcas.perfil?.marcas, completo.marcas);
});

test("el archivo ajeno se limpia como cualquier dato de afuera", () => {
  const sucio = JSON.stringify({
    formato: FORMATO_ARCHIVO,
    version: 1,
    perfil: {
      palabras: ["  aseo  ", "ASEO", "jardines"], // repetida sin distinguir mayúsculas
      rubros: ["7210", "70", "no"],
      rut: "76086428-4", // dígito verificador equivocado
      montoMin: "$1.500.000",
      marcas: { "1-1-LE26": { estado: "inventado" }, "2-2-LE26": { estado: "ganada" } },
    },
  });
  const { perfil, avisos, error } = desdeArchivo(sucio);
  assert.equal(error, null);
  assert.deepEqual(perfil?.palabras, ["aseo", "jardines"]);
  assert.deepEqual(perfil?.rubros, ["72", "70"]);
  assert.equal(perfil?.rut, null, "un RUT mal escrito no viaja a la consulta");
  assert.equal(perfil?.montoMin, 1500000);
  assert.deepEqual(Object.keys(perfil?.marcas ?? {}), ["2-2-LE26"]);
  assert.ok(
    avisos.some((a) => /RUT/.test(a)),
    "el RUT descartado se avisa",
  );
  assert.ok(
    avisos.some((a) => /marcas/.test(a)),
    "la marca descartada se avisa",
  );
});

test("resumenDePerfil dice qué hay, para poder comparar antes de reemplazar", () => {
  const r = resumenDePerfil(completo);
  assert.match(r, /2 palabras/);
  assert.match(r, /1 palabra a excluir/);
  assert.match(r, /2 rubros/);
  assert.match(r, /RUT 76086428-5/);
  assert.match(r, /1 compra marcada/);
  // El perfil vacío no se queda en blanco: dice que no trae RUT y nada más.
  assert.equal(resumenDePerfil(perfilVacio()), "sin RUT");
});
