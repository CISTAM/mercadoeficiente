// Pruebas de la normalización de regiones (lib/regiones.ts). Lo que de verdad
// importa acá es un caso concreto y verificado: las dos API de Mercado Público
// escriben O'Higgins distinto, y si no se junta, la lista miente.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  claveRegion,
  mismaRegion,
  nombreRegion,
  REGIONES,
  regionPorCodigo,
  regionPorNombre,
} from "../lib/regiones.ts";

// Tal cual vienen de cada fuente, verificado el 2026-12-27.
const V1_OHIGGINS = "Región del Libertador General Bernardo O'Higgins";
const V2_OHIGGINS = "Región del Libertador General Bernardo O´Higgins";

test("O'Higgins con apóstrofo y con acento agudo son la misma región", () => {
  assert.notEqual(V1_OHIGGINS, V2_OHIGGINS, "si fueran iguales no haría falta nada de esto");
  assert.equal(claveRegion(V1_OHIGGINS), claveRegion(V2_OHIGGINS));
  assert.ok(mismaRegion(V1_OHIGGINS, V2_OHIGGINS));
  // Y las dos se muestran con el mismo nombre, el de la API v1.
  assert.equal(nombreRegion(V2_OHIGGINS), V1_OHIGGINS);
});

test("da lo mismo la comilla que use la fuente", () => {
  const clave = claveRegion(V1_OHIGGINS);
  for (const comilla of ["'", "´", "’", "`", "‘"]) {
    const nombre = `Región del Libertador General Bernardo O${comilla}Higgins`;
    assert.equal(claveRegion(nombre), clave, nombre);
    assert.equal(regionPorNombre(nombre)?.codigo, 6, nombre);
  }
});

test("las tildes, las mayúsculas y los espacios de sobra no cambian la región", () => {
  assert.ok(mismaRegion("Región del Maule", "REGION DEL MAULE"));
  assert.ok(mismaRegion("Región de Ñuble", "Region de Nuble"));
  assert.ok(mismaRegion("Región de Valparaíso", "  region  de  valparaiso  "));
  assert.ok(mismaRegion("Región de Tarapacá", "Tarapacá"), "con y sin el prefijo Región");
});

test("los nombres cortos que usa media plataforma también se reconocen", () => {
  assert.equal(regionPorNombre("Metropolitana")?.codigo, 13);
  assert.equal(regionPorNombre("RM")?.codigo, 13);
  assert.equal(regionPorNombre("Aysén")?.codigo, 11);
  assert.equal(regionPorNombre("O'Higgins")?.codigo, 6);
  assert.equal(regionPorNombre("Magallanes")?.codigo, 12);
  // Y el nombre largo de la v1 sigue dando lo mismo que el corto.
  assert.ok(mismaRegion("Aysén", "Región Aysén del General Carlos Ibáñez del Campo"));
});

test("dos regiones distintas no se confunden", () => {
  assert.equal(mismaRegion("Región de Los Lagos", "Región de Los Ríos"), false);
  assert.equal(mismaRegion("Región de Antofagasta", "Región de Atacama"), false);
  assert.equal(mismaRegion("Región del Biobío", "Región de Ñuble"), false, "Ñuble salió del Biobío, pero no es el Biobío");
  // Las 16 claves tienen que ser 16 claves distintas, o alguna región se comería
  // a otra al juntar las facetas.
  const claves = new Set(REGIONES.map((r) => claveRegion(r.nombre)));
  assert.equal(claves.size, REGIONES.length);
});

test("sin región no hay región", () => {
  assert.equal(claveRegion(null), "");
  assert.equal(claveRegion(""), "");
  assert.equal(claveRegion("   "), "");
  assert.equal(nombreRegion(null), null);
  assert.equal(nombreRegion("  "), null);
  // Dos compras sin región no son "de la misma región".
  assert.equal(mismaRegion(null, null), false);
  assert.equal(mismaRegion("Región del Maule", null), false);
});

test("una región que no conocemos se muestra tal cual y no desaparece", () => {
  assert.equal(regionPorNombre("Región de la Antártica Chilena Austral"), null);
  assert.equal(nombreRegion("  Región Nueva  "), "Región Nueva");
  // Y sigue comparándose consigo misma, que es lo que necesita el calce.
  assert.ok(mismaRegion("Región Nueva", "region nueva"));
});

test("los códigos son los de la API v2", () => {
  assert.equal(regionPorCodigo(13)?.nombre, "Región Metropolitana de Santiago");
  assert.equal(regionPorCodigo(6)?.nombre, V1_OHIGGINS);
  assert.equal(regionPorCodigo(0), null);
  assert.equal(regionPorCodigo(17), null);
  assert.equal(regionPorCodigo(null), null);
  assert.equal(REGIONES.length, 16);
  assert.deepEqual(
    REGIONES.map((r) => r.codigo),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
  );
});
