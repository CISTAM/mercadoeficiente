import assert from "node:assert/strict";
import { test } from "node:test";
import { agregarMesOrdenes, cotizacionDeNombre, fechaCsv, resolverColumnas } from "../lib/agregadosOrdenes.ts";
import { indiceColumnas } from "../lib/datosAbiertos.ts";

const ENC = ["Codigo", "CodigoOrganismo", "codigoProductoONU", "RutSucursal", "precioNeto", "totalLineaNeto", "EsCompraAgil", "FechaEnvio", "FechaAceptacion"];

async function tablaDe(filas: string[][]) {
  async function* gen() {
    yield* filas;
  }
  return { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() };
}

// código, organismo, producto, rut, precio, total, compra ágil, envío, aceptación
const L = (oc: string, org: string, rut: string, precio: string, total: string, ca = "Si", env = "2026-12-01T10:00:00", ace = "2026-12-03T10:00:00") => [oc, org, "14111507", rut, precio, total, ca, env, ace];

test("órdenes: falla con mensaje claro si falta una columna obligatoria", () => {
  assert.throws(() => resolverColumnas(indiceColumnas(["Foo"])), /Faltan columnas en el CSV de órdenes/);
});

test("órdenes: solo entra EsCompraAgil = Si; medianas, cuartiles y totales cuadran a mano", async () => {
  const r = await agregarMesOrdenes(
    await tablaDe([
      L("1-1-PC26", "ORG1", "1-9", "100", "100"),
      L("1-1-PC26", "ORG1", "1-9", "200", "400"), // otra línea de la misma orden: 1 orden, 2 líneas
      L("2-2-PC26", "ORG1", "2-7", "300", "300"),
      L("3-3-PC26", "ORG1", "3-5", "400", "400"),
      L("4-4-OC26", "ORG1", "3-5", "9999", "9999", "No"), // no es Compra Ágil
      L("5-5-OC26", "ORG1", "3-5", "9999", "9999", "NA"), // tampoco
      L("6-6-PC26", "ORG2", "1-9", "1,07e+02", "107"), // aproximado
      L("7-7-PC26", "ORG2", "1-9", "", "0"), // sin precio: cuenta la orden pero no el precio
    ]),
  );
  assert.equal(r.filas, 8);
  assert.equal(r.lineasCompraAgil, 6);
  assert.equal(r.ordenes, 5);
  const a = r.productos.find((p) => p.organismo === "ORG1")!;
  assert.equal(a.lineas, 4);
  assert.equal(a.ordenes, 3);
  assert.equal(a.proveedores, 3);
  assert.equal(a.precioMediana, 250); // 100, 200, 300, 400
  assert.equal(a.precioP25, 175);
  assert.equal(a.precioP75, 325);
  assert.equal(a.totalNeto, 1200);
  const b = r.productos.find((p) => p.organismo === "ORG2")!;
  assert.equal(b.lineas, 1);
  assert.equal(b.precioMediana, 107);
  assert.equal(b.preciosAproximados, 1);
});

test("órdenes: los días entre envío y aceptación cuentan una vez por orden", async () => {
  const r = await agregarMesOrdenes(
    await tablaDe([
      L("1-1-PC26", "ORG1", "1-9", "100", "100", "Si", "2026-12-01T10:00:00", "2026-12-03T10:00:00"), // 2 días
      L("1-1-PC26", "ORG1", "1-9", "100", "100", "Si", "2026-12-01T10:00:00", "2026-12-03T10:00:00"), // misma orden
      L("2-2-PC26", "ORG1", "1-9", "100", "100", "Si", "2026-12-01T00:00:00", "2026-12-05T00:00:00"), // 4 días
      L("3-3-PC26", "ORG1", "1-9", "100", "100", "Si", "2026-12-05T00:00:00", "2026-12-01T00:00:00"), // al revés: se descarta
      L("4-4-PC26", "ORG1", "1-9", "100", "100", "Si", "", ""), // sin fechas
    ]),
  );
  assert.equal(r.dias.length, 1);
  assert.deepEqual(r.dias[0], { organismo: "ORG1", ordenes: 2, diasMediana: 3, diasP75: 3.5 });
});

test("fechaCsv: acepta ISO y dd/mm/aaaa, y descarta lo que no entiende", () => {
  assert.equal(fechaCsv("2026-12-01T10:00:00")?.getTime(), fechaCsv("01/12/2026 10:00:00")?.getTime());
  assert.equal(fechaCsv("01-12-2026")?.getTime(), fechaCsv("2026-12-01")?.getTime());
  assert.equal(fechaCsv("mañana"), null);
  assert.equal(fechaCsv(null), null);
});

test("órdenes: el resultado no crece con el número de filas, solo con los grupos", async () => {
  const filas: string[][] = [];
  for (let i = 0; i < 5000; i++) filas.push(L(`${i % 10}-1-PC26`, "ORG1", "1-9", String(100 + (i % 10)), "100"));
  const r = await agregarMesOrdenes(await tablaDe(filas));
  assert.equal(r.filas, 5000);
  assert.equal(r.productos.length, 1);
  assert.equal(r.dias.length, 1);
});

// ─── Las Compras Ágiles ganadas ────────────────────────────────────────────

// El encabezado completo, con lo que identifica la venta: el nombre (que trae
// el código de la cotización), el monto de la orden y su estado.
const ENC_VENTA = [...ENC, "Nombre", "MontoTotalOC_PesosChilenos", "TipoMonedaOC", "Estado"];

async function tablaVenta(filas: string[][]) {
  async function* gen() {
    yield* filas;
  }
  return { columnas: ENC_VENTA, indice: indiceColumnas(ENC_VENTA), filas: gen() };
}

test("ventas: el RUT sale de RutSucursal, no del código interno del proveedor", async () => {
  // `CodigoProveedor` NO es el RUT: es un código interno de ChileCompra (el de
  // GEOPOLIS es 2075748). Buscar el RUT ahí devuelve cero coincidencias sin
  // ningún error, que es la peor forma de fallar.
  const r = await agregarMesOrdenes(
    await tablaVenta([
      [...L("3596-405-AG26", "115302", "78.307.503-2", "5000000", "5000000"),
       "Servicio de Formulación y RS compra ágil: 3596-302-COT26", "5000000", "CLP", "Aceptada"],
    ]),
  );
  assert.equal(r.ganadas.length, 1);
  const g = r.ganadas[0];
  // Canónico, sin los puntos que trae la fuente.
  assert.equal(g.rut, "78307503-2");
  assert.equal(g.codigoOrden, "3596-405-AG26");
  assert.equal(g.monto, 5000000);
  assert.equal(g.estado, "Aceptada");
  assert.equal(g.organismo, "115302");
  // El código de la cotización va dentro del nombre, no en una columna.
  assert.equal(g.cotizacion, "3596-302-COT26");
});

test("ventas: una orden con varias líneas es UNA venta, con el producto de la mayor", async () => {
  const r = await agregarMesOrdenes(
    await tablaVenta([
      [...L("1-1-AG26", "ORG1", "11.111.111-1", "100", "100"), "Compra chica", "500", "CLP", "Aceptada"],
      ["1-1-AG26", "ORG1", "99999999", "11.111.111-1", "400", "400", "Si", "2026-12-01T10:00:00", "2026-12-03T10:00:00",
       "Compra chica", "500", "CLP", "Aceptada"],
    ]),
  );
  assert.equal(r.ganadas.length, 1, "una orden es una venta, no una por línea");
  // El producto de la línea de mayor total (400 > 100).
  assert.equal(r.ganadas[0].producto, "99999999");
  assert.equal(r.ganadas[0].monto, 500, "el monto es el de la ORDEN, no la suma de las líneas");
});

test("ventas: solo Compra Ágil; una orden de licitación no entra", async () => {
  // Las de licitación ya están en `ofertas`, con las perdedoras incluidas.
  // Guardarlas acá sería duplicar con menos información, y no cabrían: 137.277
  // órdenes en 2026-5 contra 55.595 ágiles.
  const r = await agregarMesOrdenes(
    await tablaVenta([
      [...L("1-1-AG26", "ORG1", "11.111.111-1", "100", "100", "Si"), "Ágil", "100", "CLP", "Aceptada"],
      [...L("2-2-OC26", "ORG1", "22.222.222-2", "200", "200", "No"), "De licitación", "200", "CLP", "Aceptada"],
      [...L("3-3-OC26", "ORG1", "33.333.333-3", "300", "300", "NA"), "Sin informar", "300", "CLP", "Aceptada"],
    ]),
  );
  assert.deepEqual(r.ganadas.map((g) => g.codigoOrden), ["1-1-AG26"]);
});

test("ventas: sin las columnas nuevas no se cae, solo quedan en null", async () => {
  // El encabezado viejo no las trae y el agregador tiene que seguir corriendo.
  const r = await agregarMesOrdenes(await tablaDe([L("1-1-AG26", "ORG1", "11.111.111-1", "100", "100")]));
  assert.equal(r.ganadas.length, 1);
  assert.equal(r.ganadas[0].monto, null);
  assert.equal(r.ganadas[0].nombre, null);
  assert.equal(r.ganadas[0].cotizacion, null);
  assert.equal(r.ganadas[0].rut, "11111111-1");
});

test("ventas: una orden sin RUT no genera venta", async () => {
  const r = await agregarMesOrdenes(await tablaDe([L("1-1-AG26", "ORG1", "", "100", "100")]));
  assert.equal(r.ganadas.length, 0);
});

test("cotizacionDeNombre encuentra el COT dentro del nombre de la orden", () => {
  assert.equal(
    cotizacionDeNombre("Servicio de Formulación y RS Proyectos Pavimentación compra ágil: 3596-302-COT26"),
    "3596-302-COT26",
  );
  assert.equal(cotizacionDeNombre("en minúscula 2407-799-cot26 igual"), "2407-799-COT26");
  assert.equal(cotizacionDeNombre("Compra sin cotización en el nombre"), null);
  assert.equal(cotizacionDeNombre(null), null);
  // Una licitación en el nombre NO es una cotización.
  assert.equal(cotizacionDeNombre("viene de la licitación 3540-93-L126"), null);
});
