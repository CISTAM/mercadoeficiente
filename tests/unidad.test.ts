import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  agregarMes,
  cuantil,
  interpretarSeleccionada,
  porcentajeSobrePresupuestoDeLicitaciones,
  resolverColumnas,
} from "../lib/agregadosLicitaciones.ts";
import { debeProcesar, normalizarEtag } from "../lib/archivos.ts";
import { filtrosDesdeUrl } from "../lib/busqueda.ts";
import type { LicitacionGuardada } from "../lib/busqueda.ts";
import { fichaDesdeFila, PATRON_CODIGO } from "../lib/ficha.ts";
import { PATRON_COMPRA_AGIL } from "../lib/panel.ts";
import { indiceColumnas } from "../lib/datosAbiertos.ts";
import { diaChile, fechaMercadoPublico, fechaParaApi } from "../lib/fechas.ts";
import { generarIcs, textoIcs } from "../lib/ics.ts";
import { permiteMenuContextual, SELECTOR_PERMITIDO } from "../lib/menuContextual.ts";
import { canonizarRut } from "../lib/perfil.ts";
import { filaDetalle } from "../lib/mercadoPublico.ts";
import { desglosarIva } from "../lib/montos.ts";
import { PATRON_PRODUCTO, separarPorMinimo } from "../lib/producto.ts";
import { detalles } from "./datos-prueba.ts";

test("fechas sin zona se leen en hora de Chile (verano UTC-3, invierno UTC-4)", () => {
  assert.equal(fechaMercadoPublico("2026-11-20T15:00:00")?.toISOString(), "2026-11-20T18:00:00.000Z");
  assert.equal(fechaMercadoPublico("2026-07-10T15:00:00")?.toISOString(), "2026-07-10T19:00:00.000Z");
  assert.equal(fechaMercadoPublico("2026-11-20T15:00:00.123")?.toISOString(), "2026-11-20T18:00:00.000Z");
  assert.equal(fechaMercadoPublico("2026-11-20T15:00:00Z")?.toISOString(), "2026-11-20T15:00:00.000Z");
});

test("fechas vacías o de relleno son null", () => {
  assert.equal(fechaMercadoPublico("0001-01-01T00:00:00"), null);
  assert.equal(fechaMercadoPublico(""), null);
  assert.equal(fechaMercadoPublico(null), null);
  assert.equal(fechaMercadoPublico("no es fecha"), null);
});

test("día y fecha para la API usan hora de Chile", () => {
  // 02:00 UTC del 21 = 23:00 del 20 en Chile (verano).
  const d = new Date("2026-11-21T02:00:00Z");
  assert.equal(diaChile(d), "2026-11-20");
  assert.equal(fechaParaApi(d), "20112026");
});

test("IVA: neto = total / 1,19", () => {
  assert.deepEqual(desglosarIva(119000), { total: 119000, iva: 19000, neto: 100000 });
  assert.deepEqual(desglosarIva(undefined), { total: 0, iva: 0, neto: 0 });
});

test(".ics escapa texto y agrega una alarma por recordatorio", () => {
  assert.equal(textoIcs("a;b,c\\d\ne"), "a\\;b\\,c\\\\d\\ne");
  const ics = generarIcs({
    codigo: "1-2-LE26",
    nombre: "Aseo, limpieza",
    organismo: "Muni; X",
    cierre: new Date("2026-11-20T18:00:00Z"),
    horasAntes: [1, 24],
    ahora: new Date("2026-11-17T00:00:00Z"),
  });
  assert.match(ics, /DTSTART:20261120T180000Z/);
  assert.match(ics, /TRIGGER:-PT1H/);
  assert.match(ics, /TRIGGER:-PT24H/);
  assert.doesNotMatch(ics, /PT48H/);
  assert.ok(ics.includes("SUMMARY:Cierre licitación 1-2-LE26: Aseo\\, limpieza"));
  assert.ok(ics.includes("Organismo: Muni\\; X\\n"));
  assert.ok(ics.split("\r\n").length > 10, "líneas separadas por CRLF");
});

test("filaDetalle mapea comprador, fechas e ítems adjudicados", () => {
  const fila = filaDetalle(detalles()["3333-5-L126"]);
  assert.ok(fila);
  assert.equal(fila.licitacion.estado, "Cerrada");
  assert.equal(fila.licitacion.region, "Región del Biobío");
  assert.equal(fila.licitacion.monto_estimado, 900000);
  assert.ok(fila.licitacion.fecha_cierre instanceof Date);
  assert.equal(fila.items[0].codigo_producto, "47131700");
  assert.equal(fila.items[0].proveedor_nombre, "Limpiezas del Sur SpA");
  assert.equal(filaDetalle({ Nombre: "sin código" }), null);
});

test("filtrosDesdeUrl descarta valores inválidos", () => {
  const f = filtrosDesdeUrl({
    q: "  aseo ",
    rubro: "7x",
    organismo: "7001; drop table licitaciones",
    cierreHasta: "mañana",
    pagina: "-3",
    estado: "cualquiera",
    montoMin: "1.000.000",
    orden: "drop",
  });
  assert.equal(f.q, "aseo");
  assert.equal(f.rubro, undefined);
  assert.equal(f.organismo, undefined);
  assert.equal(f.cierreHasta, undefined);
  assert.equal(f.pagina, 1);
  assert.equal(f.estado, "abiertas");
  assert.equal(f.montoMin, 1000000);
  assert.equal(f.orden, undefined);
  assert.equal(filtrosDesdeUrl({ rubro: "76", estado: "todas" }).rubro, "76");
  const validos = filtrosDesdeUrl({ organismo: "7001", cierreHasta: "2026-12-31" });
  assert.equal(validos.organismo, "7001");
  assert.equal(validos.cierreHasta, "2026-12-31");
});

test("normalizarEtag deja comparables los ETag débiles y los entrecomillados", () => {
  assert.equal(normalizarEtag('"0x8DE41A1B2C3"'), "0x8DE41A1B2C3");
  assert.equal(normalizarEtag('W/"0x8DE41A1B2C3"'), "0x8DE41A1B2C3");
  assert.equal(normalizarEtag('w/"abc"'), "abc");
  assert.equal(normalizarEtag("  abc  "), "abc");
  assert.equal(normalizarEtag(""), null);
  assert.equal(normalizarEtag('""'), null);
  assert.equal(normalizarEtag(null), null);
  assert.equal(normalizarEtag(undefined), null);
});

test("debeProcesar: ante la duda procesa, y solo se salta el mes con el mismo ETag", () => {
  const previo = (etag: string | null) => ({
    fuente: "ordenes" as const,
    anio: 2026,
    mes: 12,
    etag,
    filas: 304009,
    registros: 104386,
    procesadoEn: new Date("2026-12-21T12:00:00Z"),
  });

  // Nunca procesado.
  assert.equal(debeProcesar(null, '"abc"'), true);
  // Mismo archivo, aunque el proxy lo entregue como ETag débil o sin comillas.
  assert.equal(debeProcesar(previo('"abc"'), '"abc"'), false);
  assert.equal(debeProcesar(previo('"abc"'), 'W/"abc"'), false);
  assert.equal(debeProcesar(previo("abc"), '"abc"'), false);
  // El archivo cambió: el mes en curso se regenera a diario en el origen.
  assert.equal(debeProcesar(previo('"abc"'), '"def"'), true);
  // Sin con qué comparar, se procesa: saltarse un mes por error deja un hueco
  // silencioso en los agregados; procesarlo de más solo cuesta CPU.
  assert.equal(debeProcesar(previo(null), '"abc"'), true);
  assert.equal(debeProcesar(previo('"abc"'), null), true);
  assert.equal(debeProcesar(previo('"abc"'), ""), true);
  assert.equal(debeProcesar(previo(null), null), true);
});

// ─── Agregados de licitaciones (Fase 6, paso 3) ────────────────────────────


const ENCABEZADO = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];

async function tablaDe(filas: string[][]) {
  async function* gen() {
    yield* filas;
  }
  return { columnas: ENCABEZADO, indice: indiceColumnas(ENCABEZADO), filas: gen() };
}

test("cuantil: interpolación lineal, a mano", () => {
  assert.equal(cuantil([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(cuantil([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(cuantil([1, 2, 3, 4], 0.25), 1.75);
  assert.equal(cuantil([1, 2, 3, 4], 0.75), 3.25);
  assert.equal(cuantil([7], 0.25), 7);
});

test("resolverColumnas: falla con mensaje claro si falta una obligatoria", () => {
  assert.throws(() => resolverColumnas(indiceColumnas(["Foo"])), /Faltan columnas/);
  // El mensaje nombra el encabezado real, para no diagnosticar a ciegas.
  assert.throws(() => resolverColumnas(indiceColumnas(["Foo", "Bar"])), /El CSV trae: Foo, Bar/);
});

test("agregarMes: medianas, cuartiles, proveedores, % adjudicado y win rate cuadran a mano", async () => {
  // Los valores son los del CSV de verdad, no "Si"/"No": ver `interpretarSeleccionada`.
  const L = (lic: string, rut: string, precio: string, sel: string, adj = "", pres = "1000") => [lic, "ORG1", "44121500", rut, precio, sel, adj, pres];
  const r = await agregarMes(
    await tablaDe([
      L("1-1-LE26", "1-9", "100", "No Seleccionada"),
      L("1-1-LE26", "2-7", "200", "Seleccionada", "200"),
      L("1-1-LE26", "3-5", "300", "No Seleccionada"),
      L("1-1-LE26", "3-5", "300", "No Seleccionada"), // misma oferta en otra fila: no cuenta doble en proveedores
      L("2-2-LE26", "1-9", "400", "Seleccionada", "400", "3000"),
      L("3-3-LE26", "", "", "No Seleccionada"), // sin oferta: no entra
      ["4-4-LE26", "ORG2", "44121500", "1-9", "1,07e+02", "No Seleccionada", "", "500"], // aproximado
    ]),
  );
  assert.equal(r.filas, 7);
  assert.equal(r.licitaciones, 4);
  const a = r.productos.find((p) => p.organismo === "ORG1")!;
  assert.equal(a.ofertas, 5); // 100, 200, 300, 300, 400
  assert.equal(a.proveedores, 3);
  assert.equal(a.licitaciones, 2);
  assert.equal(a.precioMediana, 300);
  assert.equal(a.precioP25, 200);
  assert.equal(a.precioP75, 300);
  assert.equal(a.presupuestoLicitaciones, 4000); // 1000 + 3000, sin repetir la licitación 1
  assert.equal(a.adjudicado, 600);
  assert.equal(porcentajeSobrePresupuestoDeLicitaciones(a), 15);
  const b = r.productos.find((p) => p.organismo === "ORG2")!;
  assert.equal(b.precioMediana, 107);
  assert.equal(b.preciosAproximados, 1);
  // Win rate: 1-9 ofertó en 3 licitaciones y ganó 1; 2-7 ganó la única; 3-5 ofertó y no ganó.
  const w = Object.fromEntries(r.proveedores.map((x) => [x.rut, x]));
  assert.deepEqual(w["1-9"], { rut: "1-9", ofertadas: 3, ganadas: 1 });
  assert.deepEqual(w["2-7"], { rut: "2-7", ofertadas: 1, ganadas: 1 });
  assert.deepEqual(w["3-5"], { rut: "3-5", ofertadas: 1, ganadas: 0 });
});

test("agregarMes: el resultado no crece con el número de filas, solo con los grupos", async () => {
  const filas: string[][] = [];
  // Una gana, porque un mes entero sin ganadores es ahora un error a propósito.
  for (let i = 0; i < 5000; i++)
    filas.push(["1-1-LE26", "ORG1", "44121500", "1-9", String(100 + (i % 10)), i === 0 ? "Seleccionada" : "No Seleccionada", "", "1000"]);
  const r = await agregarMes(await tablaDe(filas));
  assert.equal(r.filas, 5000);
  assert.equal(r.productos.length, 1);
  assert.equal(r.proveedores.length, 1);
});

test("la oferta ganadora se reconoce por el texto entero, no por contenerlo", () => {
  // El valor real del CSV. "No Seleccionada" contiene "Seleccionada": un
  // `includes` habría dado por ganador a todo el mundo.
  assert.equal(interpretarSeleccionada("Seleccionada"), true);
  assert.equal(interpretarSeleccionada("No Seleccionada"), false);
  // Mayúsculas, espacios y tilde no cambian nada.
  assert.equal(interpretarSeleccionada("  SELECCIONADA "), true);
  assert.equal(interpretarSeleccionada("no seleccionada"), false);
  // Lo que traía el lector viejo se sigue aceptando, por si el formato vuelve.
  assert.equal(interpretarSeleccionada("Si"), true);
  assert.equal(interpretarSeleccionada("Sí"), true);
  assert.equal(interpretarSeleccionada("No"), false);
  // Lo que no se entiende no es "no ganó": es que no sabemos.
  assert.equal(interpretarSeleccionada("Adjudicada"), null);
  assert.equal(interpretarSeleccionada(""), null);
  assert.equal(interpretarSeleccionada(null), null);
});

test("si no se entiende ningún valor de la columna, la carga se cae", async () => {
  // Es exactamente lo que pasó durante nueve meses: la columna traía valores
  // que el lector no entendía, nadie ganaba, y la base guardaba ceros sin que
  // nada fallara. El mensaje tiene que nombrar lo que no se entendió.
  await assert.rejects(
    agregarMes(
      await tablaDe([
        ["1-1-LE26", "ORG1", "44121500", "1-9", "100", "Vaya a saber", "", "1000"],
        ["1-1-LE26", "ORG1", "44121500", "2-7", "200", "Vaya a saber", "", "1000"],
      ]),
    ),
    (e: Error) => {
      assert.match(e.message, /no se entendió ningún valor/i);
      assert.match(e.message, /"Vaya a saber" \(2\)/);
      assert.match(e.message, /diagnosticoColumnas/);
      return true;
    },
  );
});

test("un mes donde de verdad nadie ganó NO se cae: eso es un dato, no una falla", async () => {
  // La distinción que importa: el guardarraíl mira si la columna se entiende,
  // no si alguien ganó. Puras ofertas perdedoras es algo que pasa —licitaciones
  // aún sin adjudicar, desiertas, revocadas— y caerse ahí sería silenciar un
  // mes legítimo. Una versión anterior de este guardarraíl hacía justo eso y
  // rompió dos pruebas que ya existían.
  const r = await agregarMes(
    await tablaDe([
      ["1-1-LE26", "ORG1", "44121500", "1-9", "100", "No Seleccionada", "", "1000"],
      ["1-1-LE26", "ORG1", "44121500", "2-7", "200", "No Seleccionada", "", "1000"],
    ]),
  );
  assert.equal(r.proveedores.length, 2);
  assert.equal(
    r.proveedores.reduce((s, p) => s + p.ganadas, 0),
    0,
  );
});

test("basta con que una fila se entienda para no dar la alarma", async () => {
  // Un valor raro suelto no es el formato cambiado: mientras el resto se lea,
  // se sigue adelante y ese valor solo no cuenta como ganador.
  const r = await agregarMes(
    await tablaDe([
      ["1-1-LE26", "ORG1", "44121500", "1-9", "100", "Seleccionada", "100", "1000"],
      ["1-1-LE26", "ORG1", "44121500", "2-7", "200", "¿?", "", "1000"],
    ]),
  );
  assert.equal(r.proveedores.find((p) => p.rut === "1-9")?.ganadas, 1);
  assert.equal(r.proveedores.find((p) => p.rut === "2-7")?.ganadas, 0);
});

test("sin ofertas no hay nada que exigir: un mes vacío de postulantes no se cae", async () => {
  // "Nadie postuló" tampoco es "el lector está roto".
  const r = await agregarMes(await tablaDe([["1-1-LE26", "ORG1", "44121500", "", "", "No Seleccionada", "", "1000"]]));
  assert.equal(r.licitaciones, 1);
  assert.equal(r.proveedores.length, 0);
});

test("separarPorMinimo oculta los grupos con menos de 5 observaciones", () => {
  const { visibles, ocultos } = separarPorMinimo([{ ofertas: 4 }, { ofertas: 5 }, { ofertas: 60 }]);
  assert.equal(visibles.length, 2);
  assert.equal(ocultos, 1);
  assert.ok(PATRON_PRODUCTO.test("44121500") && !PATRON_PRODUCTO.test("4412"));
});

// ─── Ficha armada con lo guardado, cuando la API no responde ───────────────

const filaGuardada = (extra: Partial<LicitacionGuardada> = {}): LicitacionGuardada => ({
  codigo: "1513-7-LR26",
  nombre: "Agua Provincial SEM 1-2027",
  estado: "Publicada",
  codigo_estado: 5,
  descripcion: null,
  tipo: null,
  organismo_codigo: null,
  organismo_nombre: null,
  unidad_nombre: null,
  rut_unidad: null,
  region: null,
  comuna: null,
  monto_estimado: null,
  moneda: null,
  detalle: null,
  fecha_publicacion: null,
  fecha_cierre: new Date("2026-12-28T18:01:00.000Z"),
  fecha_adjudicacion: null,
  actualizado_en: new Date("2026-12-27T17:24:00.000Z"),
  ...extra,
});

test("fichaDesdeFila arma lo mínimo para decidir: nombre, estado y cierre", () => {
  const d = fichaDesdeFila(filaGuardada(), []);
  assert.equal(d.CodigoExterno, "1513-7-LR26");
  assert.equal(d.Nombre, "Agua Provincial SEM 1-2027");
  assert.equal(d.CodigoEstado, 5);
  // La fecha lleva Z: `fechaMercadoPublico` la respeta en vez de leerla como
  // hora de Chile, que la correría tres horas.
  assert.equal(fechaMercadoPublico(d.Fechas?.FechaCierre)?.toISOString(), "2026-12-28T18:01:00.000Z");
  assert.deepEqual(d.Items, { Cantidad: 0, Listado: [] });
});

test("fichaDesdeFila no inventa: lo que falta queda sin definir, no en cero ni vacío", () => {
  const d = fichaDesdeFila(filaGuardada(), []);
  assert.equal(d.MontoEstimado, undefined, "sin monto no es 0: un 0 diría que el organismo informó cero");
  assert.equal(d.Descripcion, undefined);
  assert.equal(d.Comprador?.NombreOrganismo, undefined);
  assert.equal(d.Fechas?.FechaPublicacion, undefined);
  assert.equal(d.Moneda, "CLP", "la moneda sí tiene un valor por omisión, como en la API");
});

test("fichaDesdeFila convierte los numeric de Postgres, que llegan como texto", () => {
  const d = fichaDesdeFila(filaGuardada({ monto_estimado: "5500000.00", moneda: "CLP" }), []);
  assert.equal(d.MontoEstimado, 5500000);
  assert.equal(desglosarIva(d.MontoEstimado).total, 5500000);
});

test("fichaDesdeFila pasa los ítems guardados y su adjudicación", () => {
  const d = fichaDesdeFila(filaGuardada(), [
    {
      correlativo: 1,
      codigo_producto: "43211503",
      codigo_categoria: "43211503",
      categoria: "Tecnología / Computadores",
      nombre_producto: "Notebook",
      descripcion: "14 pulgadas",
      cantidad: "3",
      unidad: "Unidad",
      proveedor_rut: "76.111.111-1",
      proveedor_nombre: "Comercial Ltda.",
      cantidad_adjudicada: "3",
      monto_unitario: "450000",
    },
    {
      correlativo: 2,
      codigo_producto: "44121500",
      codigo_categoria: null,
      categoria: null,
      nombre_producto: "Resmas",
      descripcion: null,
      cantidad: "10",
      unidad: null,
      proveedor_rut: null,
      proveedor_nombre: null,
      cantidad_adjudicada: null,
      monto_unitario: null,
    },
  ]);
  const items = d.Items?.Listado ?? [];
  assert.equal(items.length, 2);
  assert.equal(items[0].Cantidad, 3);
  assert.equal(items[0].Adjudicacion?.NombreProveedor, "Comercial Ltda.");
  assert.equal(items[0].Adjudicacion?.MontoUnitario, 450000);
  // Sin proveedor la adjudicación va en null, como la manda la API: así la
  // pantalla muestra "—" y no una adjudicación a nadie.
  assert.equal(items[1].Adjudicacion, null);
});

// ─── RUT canónico y ofertas por licitación (migración 007) ─────────────────

test("canonizarRut: una sola forma para lo que la fuente escribe de varias maneras", () => {
  // El caso que rompió la consulta: la base guardaba con puntos y el código
  // buscaba sin ellos, así que el historial del perfil volvía vacío siempre.
  assert.equal(canonizarRut("78.307.503-2"), "78307503-2");
  assert.equal(canonizarRut("78307503-2"), "78307503-2");
  assert.equal(canonizarRut(" 78.307.503-2 "), "78307503-2");
  // 3.585 RUT de la fuente terminaban en k minúscula.
  assert.equal(canonizarRut("92.288.000-k"), "92288000-K");
  assert.equal(canonizarRut("92288000-K"), "92288000-K");
  // Sin guion también se entiende.
  assert.equal(canonizarRut("783075032"), "78307503-2");
});

test("canonizarRut: NO valida el dígito verificador, a diferencia de normalizarRut", () => {
  // Un RUT mal digitado en el CSV es una oferta real de un proveedor real:
  // descartarla perdería el dato. Se guarda limpio y se nota.
  assert.equal(canonizarRut("78.307.503-9"), "78307503-9");
  // Lo que no parece un RUT se devuelve entero, no vacío ni nulo.
  assert.equal(canonizarRut("no soy un rut"), "NOSOYUNRUT");
  assert.equal(canonizarRut(""), "");
});

test("agregarMes: la oferta guarda el presupuesto de la licitación completa", async () => {
  // Es el mismo `MontoEstimado` para todos los oferentes, porque es de la
  // licitación y no de la línea. Sirve para "¿este organismo adjudica lo que
  // presupuesta?", que en `agregados_licitaciones` no se puede responder:
  // allá la fila es por producto y la comparación mezcla el presupuesto entero
  // con lo adjudicado de un solo producto.
  const r = await agregarMes(
    await tablaDe([
      ["1-1-LE26", "ORG1", "44121500", "76.830.090-9", "100", "No Seleccionada", "", "5000"],
      ["1-1-LE26", "ORG1", "44121500", "77.711.273-2", "90", "Seleccionada", "4500", "5000"],
    ]),
  );
  assert.equal(r.ofertas.length, 2);
  for (const o of r.ofertas) assert.equal(o.presupuesto, 5000);
  // Sumar lo adjudicado de todos los oferentes sí es comparable con ese
  // presupuesto: 4500 de 5000 es el 90 % y ambos hablan de la misma licitación.
  const adjudicado = r.ofertas.reduce((s, o) => s + o.adjudicado, 0);
  assert.equal(adjudicado / r.ofertas[0].presupuesto!, 0.9);
});

test("agregarMes: sin presupuesto declarado la oferta queda en null, no en cero", async () => {
  // Cero diría "presupuesto de $0" y arruinaría cualquier promedio; null dice
  // "el organismo no lo declaró", que es lo que pasa de verdad.
  const r = await agregarMes(
    await tablaDe([["1-1-LE26", "ORG1", "44121500", "76.830.090-9", "100", "No Seleccionada", "", ""]]),
  );
  assert.equal(r.ofertas[0].presupuesto, null);
});

test("agregarMes: una oferta sin organismo ni producto conserva su presupuesto", async () => {
  // Esa fila no entra a los agregados por producto, pero sí es una oferta. El
  // presupuesto se lee antes de descartarla, o se perdería justo en las filas
  // que la fuente trae incompletas.
  const r = await agregarMes(
    await tablaDe([["1-1-LE26", "", "", "76.830.090-9", "100", "No Seleccionada", "", "5000"]]),
  );
  assert.equal(r.ofertas.length, 1);
  assert.equal(r.ofertas[0].presupuesto, 5000);
  assert.equal(r.productos.length, 0);
});

const ENCABEZADO_CON_ORGANISMO = [...ENCABEZADO, "NombreOrganismo"];

async function tablaConOrganismo(filas: string[][]) {
  async function* gen() {
    yield* filas;
  }
  return { columnas: ENCABEZADO_CON_ORGANISMO, indice: indiceColumnas(ENCABEZADO_CON_ORGANISMO), filas: gen() };
}

test("agregarMes: guarda el nombre de cada organismo una sola vez", async () => {
  // Es la única fuente del nombre para los ~1.100 organismos del histórico: la
  // tabla `licitaciones` solo tiene los que se consultaron por la API.
  const r = await agregarMes(
    await tablaConOrganismo([
      ["20-1-LE26", "ORG-A", "44121500", "11.111.111-1", "100", "Seleccionada", "100", "1000", "Municipalidad de Pirque"],
      ["20-1-LE26", "ORG-A", "44121501", "22.222.222-2", "200", "No Seleccionada", "", "1000", "Municipalidad de Pirque"],
      ["20-2-LE26", "ORG-B", "44121500", "11.111.111-1", "300", "No Seleccionada", "", "1000", "Hospital de Talca"],
    ]),
  );
  assert.deepEqual(
    r.organismos.sort((a, b) => a.codigo.localeCompare(b.codigo)),
    [
      { codigo: "ORG-A", nombre: "Municipalidad de Pirque" },
      { codigo: "ORG-B", nombre: "Hospital de Talca" },
    ].sort((a, b) => a.codigo.localeCompare(b.codigo)),
  );
});

test("agregarMes: el nombre del organismo se toma aunque la línea no tenga oferente", async () => {
  // Una línea sin postulantes no genera oferta, pero sí dice cómo se llama el
  // organismo. La lectura va antes del `continue` justo por esto.
  const r = await agregarMes(
    await tablaConOrganismo([["21-1-LE26", "ORG-C", "44121500", "", "", "No Seleccionada", "", "1000", "Servicio de Salud Ñuble"]]),
  );
  assert.equal(r.ofertas.length, 0);
  assert.deepEqual(r.organismos, [{ codigo: "ORG-C", nombre: "Servicio de Salud Ñuble" }]);
});

test("agregarMes: sin la columna del nombre del organismo no se cae", async () => {
  const r = await agregarMes(
    await tablaDe([["22-1-LE26", "ORG-D", "44121500", "33.333.333-3", "400", "Seleccionada", "400", "1000"]]),
  );
  assert.equal(r.organismos.length, 0);
  assert.equal(r.ofertas.length, 1);
});

const ENCABEZADO_CON_NOMBRE = [...ENCABEZADO, "NombreProveedor"];

async function tablaConNombre(filas: string[][]) {
  async function* gen() {
    yield* filas;
  }
  return { columnas: ENCABEZADO_CON_NOMBRE, indice: indiceColumnas(ENCABEZADO_CON_NOMBRE), filas: gen() };
}

test("agregarMes: una oferta por (licitación, proveedor), con las líneas sumadas", async () => {
  // Dos líneas del mismo proveedor en la misma licitación son UNA oferta: una
  // decisión comercial, no dos. El monto se suma y las líneas se cuentan.
  const r = await agregarMes(
    await tablaConNombre([
      ["1-1-LE26", "ORG1", "44121500", "76.830.090-9", "100", "No Seleccionada", "", "1000", "Ferretería Sur"],
      ["1-1-LE26", "ORG1", "44121501", "76.830.090-9", "250", "No Seleccionada", "", "1000", "Ferretería Sur"],
      ["1-1-LE26", "ORG1", "44121500", "77.711.273-2", "300", "Seleccionada", "900", "1000", "Insumos Norte"],
    ]),
  );
  assert.equal(r.ofertas.length, 2);
  const mia = r.ofertas.find((o) => o.rut === "76830090-9")!;
  assert.equal(mia.licitacion, "1-1-LE26");
  assert.equal(mia.monto, 350); // 100 + 250
  assert.equal(mia.lineas, 2);
  assert.equal(mia.gano, false);
  assert.equal(mia.adjudicado, 0);
  assert.equal(mia.organismo, "ORG1");
  // El producto guardado es el de su línea más cara: la que mejor la describe.
  assert.equal(mia.producto, "44121501");
  const rival = r.ofertas.find((o) => o.rut === "77711273-2")!;
  assert.equal(rival.gano, true);
  assert.equal(rival.adjudicado, 900);
  assert.equal(rival.lineas, 1);
  // Los RUT se guardan canónicos, sin los puntos que trae el CSV.
  assert.deepEqual(
    r.ofertas.map((o) => o.rut).sort(),
    ["76830090-9", "77711273-2"],
  );
  assert.deepEqual(
    r.nombres.sort((a, b) => a.rut.localeCompare(b.rut)),
    [
      { rut: "76830090-9", nombre: "Ferretería Sur" },
      { rut: "77711273-2", nombre: "Insumos Norte" },
    ],
  );
});

test("agregarMes: gana la oferta si GANÓ ALGUNA de sus líneas, no todas", async () => {
  // Una licitación se adjudica por línea: quedarse con una basta para haber
  // ganado. Exigir todas marcaría como perdedor a quien se llevó la mitad.
  const r = await agregarMes(
    await tablaConNombre([
      ["5-5-LE26", "ORG9", "44121500", "11.111.111-1", "100", "Seleccionada", "100", "1000", "Uno"],
      ["5-5-LE26", "ORG9", "44121501", "11.111.111-1", "200", "No Seleccionada", "", "1000", "Uno"],
    ]),
  );
  assert.equal(r.ofertas.length, 1);
  assert.equal(r.ofertas[0].gano, true);
  assert.equal(r.ofertas[0].adjudicado, 100);
  assert.equal(r.ofertas[0].lineas, 2);
  assert.deepEqual(r.proveedores, [{ rut: "11111111-1", ofertadas: 1, ganadas: 1 }]);
});

test("agregarMes: sin la columna del nombre no se cae, solo no hay nombres", async () => {
  // El encabezado viejo no la trae y el agregador tiene que seguir funcionando.
  const r = await agregarMes(
    await tablaDe([["7-7-LE26", "ORG1", "44121500", "22.222.222-2", "500", "Seleccionada", "500", "1000"]]),
  );
  assert.equal(r.nombres.length, 0);
  assert.equal(r.ofertas.length, 1);
  assert.equal(r.ofertas[0].rut, "22222222-2");
});

test("agregarMes: las líneas aproximadas se cuentan en la oferta", async () => {
  const r = await agregarMes(
    await tablaDe([
      ["8-8-LE26", "ORG1", "44121500", "33.333.333-3", "1,07e+08", "No Seleccionada", "", "1000"],
      ["8-8-LE26", "ORG1", "44121500", "33.333.333-3", "200", "No Seleccionada", "", "1000"],
    ]),
  );
  assert.equal(r.ofertas.length, 1);
  assert.equal(r.ofertas[0].aproximados, 1);
  assert.equal(r.ofertas[0].lineas, 2);
});

// ─── La extensión ──────────────────────────────────────────────────────────

// Los códigos se leen del archivo real de la extensión, no de una copia: si
// alguien cambia el patrón allá, estas pruebas lo ven. La extensión es JS
// suelto, sin build, así que no se puede importar.
const PANEL_JS = readFileSync(new URL("../extension/panel.js", import.meta.url), "utf8");
const FONDO_JS = readFileSync(new URL("../extension/fondo.js", import.meta.url), "utf8");

function patronDe(fuente: string, nombre: string): RegExp {
  const m = new RegExp(`const ${nombre} = (/.+/);`).exec(fuente);
  assert.ok(m, `no se encontró ${nombre} en el archivo de la extensión`);
  const cuerpo = m[1].slice(1, m[1].lastIndexOf("/"));
  return new RegExp(cuerpo);
}

test("la extensión detecta los mismos códigos que acepta el servidor", () => {
  // El patrón de la extensión busca DENTRO de un texto, así que es más
  // estrecho que PATRON_CODIGO; lo que no puede es rechazar un código real.
  // Pasaba con 3540-93-L126 y 750-1-L124: el tipo lleva un dígito ("L1") y el
  // sufijo quedaba en tres cifras, que el patrón fijo de dos no tomaba. La
  // extensión no pintaba NADA en esas licitaciones.
  const buscar = patronDe(PANEL_JS, "BUSCAR");
  const reales = [
    "3540-93-L126",
    "750-1-L124",
    "906816-27-LP26",
    "3637-44-LE26",
    "2407-799-COT26",
    "3596-405-AG26",
    "1234-5-LR24",
  ];
  for (const codigo of reales) {
    assert.ok(PATRON_CODIGO.test(codigo), `el servidor rechaza ${codigo}`);
    assert.ok(buscar.test(codigo), `la extensión no detecta ${codigo}`);
  }
});

test("la extensión no toma por código cualquier cosa con guiones", () => {
  const buscar = patronDe(PANEL_JS, "BUSCAR");
  for (const texto of ["12-3-45", "abc-de-fg12", "2026-12-27", "1-1-TOOLONG123456"]) {
    assert.equal(buscar.test(texto), false, `detectó ${texto} como código`);
  }
});

test("el service worker llama al dominio que responde, no al que redirige", () => {
  // Verificado con curl contra producción: www responde 307 hacia el apex, y
  // un fetch que sigue un redirect fuera de host_permissions falla sin pintar
  // nada. Con `www` en la URL la extensión no funcionaba en ninguna ficha.
  assert.match(FONDO_JS, /const API = "https:\/\/mercadoeficiente\.cl\/api\/panel\/"/);
  const manifiesto = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  // Los dos hosts declarados: el que responde y el que redirige.
  assert.deepEqual(manifiesto.host_permissions, [
    "https://mercadoeficiente.cl/*",
    "https://www.mercadoeficiente.cl/*",
  ]);
  // Nunca pide permiso sobre el portal: el content script no necesita host_permissions.
  assert.equal(
    manifiesto.host_permissions.some((h: string) => h.includes("mercadopublico")),
    false,
  );
  assert.equal(manifiesto.permissions, undefined, "la extensión no debe pedir permisos extra");
});

test("el patrón de compra ágil distingue COT de una licitación", () => {
  // Sin esta distinción el endpoint consultaba la API de licitaciones para un
  // código -COT y devolvía 502 en toda ficha de Compra Ágil.
  for (const c of ["2407-799-COT26", "3596-302-COT26", "5684-539-COT26"]) {
    assert.ok(PATRON_COMPRA_AGIL.test(c), `${c} debería ser compra ágil`);
  }
  for (const c of ["3540-93-L126", "906816-27-LP26", "3596-405-AG26"]) {
    assert.equal(PATRON_COMPRA_AGIL.test(c), false, `${c} NO es compra ágil`);
  }
});
