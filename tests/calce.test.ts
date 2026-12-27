import assert from "node:assert/strict";
import { test } from "node:test";
import { apareceComoPalabra, calcular, conviene, PESOS, sinTildes, type CompraParaCalce } from "../lib/calce.ts";
import { perfilVacio, type PerfilLocal } from "../lib/perfil.ts";

const perfilDe = (p: Partial<PerfilLocal>): PerfilLocal => ({ ...perfilVacio(), ...p });

const compraDe = (c: Partial<CompraParaCalce>): CompraParaCalce => ({
  codigo: "1-1-LE26",
  nombre: "Servicio de mantención de áreas verdes",
  ...c,
});

test("sinTildes deja comparable lo que el buscador ya compara igual", () => {
  assert.equal(sinTildes("Construcción"), "construccion");
  assert.equal(sinTildes("ÁREAS VERDES"), "areas verdes");
  assert.equal(sinTildes("Ñuñoa"), "nunoa");
});

test("una palabra calza como palabra, no como trozo de otra", () => {
  assert.equal(apareceComoPalabra("Reparación de obra gruesa", "obra"), true);
  assert.equal(apareceComoPalabra("Equipos de maniobra", "obra"), false, "maniobra no es obra");
  assert.equal(apareceComoPalabra("Mantención de áreas verdes", "áreas verdes"), true, "varias palabras, enteras");
  assert.equal(apareceComoPalabra("Mantención de areas verdes", "ÁREAS VERDES"), true, "sin tildes y en mayúsculas");
  assert.equal(apareceComoPalabra("Servicio de aseo", "aseo industrial"), false, "no calza a medias");
  assert.equal(apareceComoPalabra("lo que sea", ""), false);
  assert.equal(apareceComoPalabra("Poda, riego y césped", "riego"), true, "la coma no pega las palabras");
});

test("una palabra de excluir saca la compra y dice cuál fue", () => {
  const c = calcular(
    compraDe({ nombre: "Demolición y retiro de escombros" }),
    perfilDe({ palabras: ["retiro"], excluir: ["demolición"] }),
  );
  assert.equal(c.excluida, true);
  assert.equal(c.excluyo, "demolición");
  assert.equal(c.total, 0, "una compra excluida vale 0 aunque calce en lo demás");
  assert.match(c.partes[0].porque, /Excluida por tu palabra "demolición"/);
});

test("el calce perfecto da 100 y el total nunca se pasa", () => {
  const c = calcular(
    compraDe({
      nombre: "Mantención de áreas verdes",
      rubros: ["70"],
      region: "Región Metropolitana de Santiago",
      montoEstimado: 5_000_000,
    }),
    perfilDe({
      palabras: ["áreas verdes"],
      rubros: ["70"],
      region: "Región Metropolitana de Santiago",
      montoMin: 1_000_000,
    }),
  );
  assert.equal(c.total, 100);
  assert.equal(c.excluida, false);
  assert.deepEqual(c.calzaron, ["áreas verdes"]);
  // Las partes suman el total, que es lo que hace auditable el número.
  assert.equal(
    c.partes.reduce((s, p) => s + p.puntos, 0),
    100,
  );
});

test("producto: una palabra ya vale harto, y calzar todas llega al máximo", () => {
  const puntos = (palabras: string[], nombre: string) =>
    calcular(compraDe({ nombre }), perfilDe({ palabras })).partes.find((p) => p.parte === "producto")!.puntos;

  // Calzan todas: el máximo, sean una o cinco.
  assert.equal(puntos(["aseo"], "Servicio de aseo"), PESOS.producto);
  assert.equal(puntos(["aseo", "poda"], "Servicio de aseo y poda"), PESOS.producto);
  // Calza una de cinco: no es el máximo, pero tampoco una miseria.
  const unaDeCinco = puntos(["aseo", "poda", "riego", "césped", "retiro"], "Servicio de aseo");
  assert.ok(unaDeCinco > PESOS.producto * 0.5, `dio ${unaDeCinco}`);
  assert.ok(unaDeCinco < PESOS.producto, `dio ${unaDeCinco}`);
  // Más palabras calzadas, más puntos.
  assert.ok(puntos(["aseo", "poda"], "Servicio de aseo y poda") > puntos(["aseo", "poda"], "Servicio de aseo"));
});

test("un perfil vacío da 0 y cada parte explica que falta llenarlo", () => {
  const c = calcular(compraDe({ region: "Región de Atacama", montoEstimado: 1000 }), perfilVacio());
  assert.equal(c.total, 0);
  assert.deepEqual(c.calzaron, []);
  for (const p of c.partes.filter((x) => x.parte !== "exigencias")) {
    assert.match(p.porque, /No (pusiste|elegiste|dijiste)/, `la parte ${p.parte} no explica qué falta`);
  }
});

test("si nada calza, la compra no da puntos de producto pero sí de lo demás", () => {
  const c = calcular(
    compraDe({ nombre: "Compra de neumáticos", rubros: ["25"], region: "Región de Atacama", montoEstimado: 2_000_000 }),
    perfilDe({ palabras: ["áreas verdes"], rubros: ["70"], region: "Región de Atacama", montoMin: 1_000_000 }),
  );
  const porParte = Object.fromEntries(c.partes.map((p) => [p.parte, p.puntos]));
  assert.equal(porParte.producto, 0);
  assert.equal(porParte.rubro, 0, "el rubro no está en el perfil");
  assert.equal(porParte.territorio, PESOS.territorio, "pero sí es su región");
  assert.equal(porParte.monto, PESOS.monto);
  assert.match(c.partes[0].porque, /Ninguna de tus palabras/);
});

test("los datos que nos faltan dan media parte y lo dicen, en vez de castigar la compra", () => {
  const c = calcular(
    // Sin rubros cargados, sin región y sin monto publicado.
    compraDe({ nombre: "Mantención de áreas verdes" }),
    perfilDe({ palabras: ["áreas verdes"], rubros: ["70"], region: "Región de Ñuble", montoMin: 500_000 }),
  );
  const porParte = Object.fromEntries(c.partes.map((p) => [p.parte, p.puntos]));
  assert.equal(porParte.rubro, Math.round(PESOS.rubro / 2));
  assert.equal(porParte.territorio, Math.round(PESOS.territorio / 2));
  assert.equal(porParte.monto, Math.round(PESOS.monto / 2));
  assert.match(c.partes.find((p) => p.parte === "rubro")!.porque, /no tiene sus productos cargados/);
  assert.match(c.partes.find((p) => p.parte === "monto")!.porque, /no publica monto estimado/);
});

test("despachar a una región cuenta igual que estar en ella", () => {
  const perfil = perfilDe({ region: "Región Metropolitana de Santiago", despacho: ["Región de Valparaíso"] });
  const enValparaiso = calcular(compraDe({ region: "Región de Valparaíso" }), perfil);
  const enAtacama = calcular(compraDe({ region: "Región de Atacama" }), perfil);
  const territorio = (c: ReturnType<typeof calcular>) => c.partes.find((p) => p.parte === "territorio")!;
  assert.equal(territorio(enValparaiso).puntos, PESOS.territorio);
  assert.match(territorio(enValparaiso).porque, /Despachas a/);
  assert.equal(territorio(enAtacama).puntos, 0);
  assert.match(territorio(enAtacama).porque, /no despachas ahí/);
});

test("un monto bajo el mínimo no se castiga igual que uno diez veces menor", () => {
  const perfil = perfilDe({ montoMin: 1_000_000 });
  const parte = (m: number) => calcular(compraDe({ montoEstimado: m }), perfil).partes.find((p) => p.parte === "monto")!;
  const casi = parte(900_000).puntos;
  const lejos = parte(100_000).puntos;
  assert.ok(casi > lejos, `900.000 (${casi}) debería dar más que 100.000 (${lejos})`);
  assert.equal(parte(1_000_000).puntos, PESOS.monto, "justo en el mínimo ya cuenta entero");
});

test("las exigencias descuentan, con tope y con su porqué", () => {
  const perfil = perfilDe({ palabras: ["áreas verdes"], rubros: ["70"], region: "Región de Atacama", montoMin: 1 });
  const base = compraDe({ rubros: ["70"], region: "Región de Atacama", montoEstimado: 1_000_000 });
  const limpia = calcular(base, perfil);
  const exigente = calcular(
    { ...base, visitaTerreno: true, muestras: true, exigeExperiencia: true, anexosFaltantes: 5 },
    perfil,
  );
  assert.equal(limpia.total, 100);
  assert.ok(exigente.total < limpia.total, "exigir más tiene que bajar el calce");
  const descuento = exigente.partes.find((p) => p.parte === "exigencias")!;
  assert.ok(descuento.puntos < 0);
  assert.ok(descuento.puntos >= -25, `el tope es 25 puntos, dio ${descuento.puntos}`);
  assert.match(descuento.porque, /visita a terreno/);
  assert.match(descuento.porque, /faltan 5 anexos/);
  assert.match(calcular(base, perfil).partes.find((p) => p.parte === "exigencias")!.porque, /Sin exigencias/);
});

test("el total nunca sale del rango 0 a 100", () => {
  const perfil = perfilDe({ palabras: ["aseo"], montoMin: 1 });
  const muyExigente = calcular(
    compraDe({ nombre: "aseo", visitaTerreno: true, muestras: true, exigeExperiencia: true, anexosFaltantes: 99 }),
    perfil,
  );
  assert.ok(muyExigente.total >= 0 && muyExigente.total <= 100, `dio ${muyExigente.total}`);
});

test("conviene: calce por monto esperado dividido por los que compiten", () => {
  // Calce medio en una compra grande con poca competencia gana a calce alto en
  // una chica con mucha: es justo lo que el orden quiere decir.
  const grandeSolo = conviene(60, 20_000_000, 2);
  const chicaLlena = conviene(95, 500_000, 20);
  assert.ok(grandeSolo > chicaLlena, `${grandeSolo} debería superar a ${chicaLlena}`);
  // Más competencia por el mismo monto conviene menos.
  assert.ok(conviene(80, 1_000_000, 3) > conviene(80, 1_000_000, 30));
  // Faltar un dato no divide por cero ni devuelve NaN.
  for (const v of [conviene(50, null, null), conviene(50, 0, 0), conviene(0, 1_000_000, 5)]) {
    assert.ok(Number.isFinite(v), `dio ${v}`);
  }
  assert.equal(conviene(0, 1_000_000, 5), 0, "sin calce no conviene, por grande que sea");
});
