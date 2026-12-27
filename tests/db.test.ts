// Pruebas contra Postgres real. En CI la base la da el servicio `postgres` del
// workflow; si falta DATABASE_URL en CI, la prueba FALLA (no se salta).
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { armarPanel, preciosDePanel } from "../lib/panel.ts";
import { codigosProductos, obtenerProducto } from "../lib/producto.ts";
import { agregadosDeProducto, procesarMes, winRateDeProveedor } from "../lib/agregadosLicitaciones.ts";
import { indiceColumnas } from "../lib/datosAbiertos.ts";
import { mesesProcesados, obtenerArchivo, registrarArchivo, revisarMes } from "../lib/archivos.ts";
import { buscar, obtenerLicitacion, opcionesFiltros } from "../lib/busqueda.ts";
import { armarLista, CIERRES, FILTROS_POR_DEFECTO, opcionesDePerfil, type FiltrosLista } from "../lib/lista.ts";
import { perfilVacio, type PerfilLocal } from "../lib/perfil.ts";
import { cerrarDb, db, type Sql } from "../lib/db.ts";
import { codigosDirectorio, listarOrganismos, listarRubros, obtenerOrganismo, obtenerRubro } from "../lib/directorio.ts";
import { diaChile } from "../lib/fechas.ts";
import { consultasUsadasHoy, ejecutarIngesta } from "../lib/ingesta.ts";
import type { LicitacionApi } from "../lib/mercadoPublico.ts";
import { migrar } from "../scripts/migrar.ts";
import { apiFalsa, detalles, itemListado } from "./datos-prueba.ts";

const hayBase = Boolean(process.env.DATABASE_URL);
if (!hayBase && process.env.CI) throw new Error("Falta DATABASE_URL en CI: el servicio postgres no está configurado.");

describe("base de datos", { skip: hayBase ? false : "sin DATABASE_URL (en local)" }, () => {
  let sql: Sql;
  const ticket = "ticket-de-prueba";

  before(async () => {
    sql = db();
    await sql.unsafe("drop schema public cascade; create schema public;");
    const aplicadas = await migrar(sql);
    assert.deepEqual(aplicadas, ["001_inicial.sql", "002_archivos_procesados.sql", "003_agregados_licitaciones.sql", "004_presupuesto_licitaciones.sql", "005_agregados_ordenes.sql"]);
    assert.deepEqual(await migrar(sql), [], "migrar dos veces no reaplica");
  });

  after(async () => {
    await cerrarDb();
  });

  let datos = detalles();
  let listado: LicitacionApi[] = Object.values(datos).map(itemListado);
  let fallo: number | null = null;
  const api = apiFalsa({ listado: () => listado, detalles: () => datos, fallarCon: () => fallo });
  const opciones = () => ({ sql, ticket, fetch: api.fetch, pausaMs: 0 });

  test("presupuesto: con 2 consultas solo pide 1 detalle (el de cierre más próximo)", async () => {
    const r = await ejecutarIngesta({ ...opciones(), presupuesto: 2 });
    assert.equal(r.consultas, 2);
    assert.equal(r.nuevas, 3);
    assert.equal(r.detalladas, 1);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from licitaciones where detalle is not null`;
    assert.equal(n, 1);
    // El listado trae la cerrada con cierre hace 2 días: es la de cierre más próximo.
    assert.ok(await obtenerLicitacion(sql, "3333-5-L126").then((l) => l?.detalle));
  });

  test("segunda corrida completa los detalles sin duplicar filas", async () => {
    const r = await ejecutarIngesta(opciones());
    assert.equal(r.nuevas, 0);
    assert.equal(r.detalladas, 2);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from licitaciones`;
    assert.equal(n, 3);
    const [{ items }] = await sql<{ items: number }[]>`select count(*)::int as items from items`;
    assert.equal(items, 3);
  });

  test("tercera corrida no vuelve a pedir detalles recientes (1 sola consulta)", async () => {
    const antes = api.llamadas.length;
    const r = await ejecutarIngesta(opciones());
    assert.equal(r.consultas, 1);
    assert.equal(api.llamadas.length - antes, 1);
  });

  test("un cambio de estado en el listado fuerza a refrescar el detalle", async () => {
    datos = detalles();
    datos["2222-10-LP26"] = { ...datos["2222-10-LP26"], CodigoEstado: 19 };
    listado = listado.map((l) => (l.CodigoExterno === "2222-10-LP26" ? { ...l, CodigoEstado: 19 } : l));
    const r = await ejecutarIngesta(opciones());
    assert.equal(r.detalladas, 1);
    assert.equal((await obtenerLicitacion(sql, "2222-10-LP26"))?.estado, "Suspendida");
    // Se restaura para las pruebas de búsqueda.
    datos = detalles();
    listado = Object.values(datos).map(itemListado);
    await ejecutarIngesta(opciones());
  });

  test("registra las consultas del día y respeta el límite diario", async () => {
    const usadas = await consultasUsadasHoy(sql, new Date());
    assert.equal(usadas, api.llamadas.length);
    const r = await ejecutarIngesta({ ...opciones(), limiteDiario: usadas });
    assert.equal(r.consultas, 0);
    assert.equal(r.cortadaPor, "límite diario alcanzado");
  });

  test("un 429 de la API corta la corrida y no sigue gastando cuota", async () => {
    await sql`update licitaciones set detalle_en = null`;
    let n = 0;
    fallo = null;
    const api429 = apiFalsa({
      listado: () => listado,
      detalles: () => datos,
      fallarCon: () => (++n > 1 ? 429 : null),
    });
    const r = await ejecutarIngesta({ sql, ticket, fetch: api429.fetch, pausaMs: 0 });
    assert.equal(r.consultas, 2);
    assert.match(r.cortadaPor ?? "", /429/);
    await ejecutarIngesta(opciones());
  });

  test("buscar 'aseo' en Región del Biobío devuelve solo la abierta", async () => {
    const { filas, total } = await buscar(sql, { q: "aseo", region: "Región del Biobío" });
    assert.equal(total, 1);
    assert.equal(filas[0].codigo, "1234-56-LE26");
  });

  test("con estado 'todas' también aparece la cerrada", async () => {
    const { filas } = await buscar(sql, { q: "aseo", region: "Región del Biobío", estado: "todas" });
    assert.deepEqual(filas.map((f) => f.codigo).sort(), ["1234-56-LE26", "3333-5-L126"]);
  });

  test("búsqueda sin tildes: 'construccion' encuentra 'Construcción'", async () => {
    const { filas } = await buscar(sql, { q: "construccion" });
    assert.deepEqual(filas.map((f) => f.codigo), ["2222-10-LP26"]);
  });

  test("filtro por rubro (segmento UNSPSC) y por monto", async () => {
    assert.deepEqual((await buscar(sql, { rubro: "76" })).filas.map((f) => f.codigo), ["1234-56-LE26"]);
    assert.deepEqual((await buscar(sql, { montoMin: 50000000 })).filas.map((f) => f.codigo), ["2222-10-LP26"]);
  });

  test("texto con sintaxis rara no rompe la consulta", async () => {
    const { total } = await buscar(sql, { q: "'); drop table licitaciones; --" });
    assert.equal(total, 0);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from licitaciones`;
    assert.equal(n, 3);
  });

  test("opciones de filtros: regiones, rubros y organismos con nombre", async () => {
    const { regiones, rubros, organismos } = await opcionesFiltros(sql);
    assert.ok(regiones.some((r) => r.valor === "Región del Biobío" && r.cantidad === 2));
    assert.ok(rubros.some((r) => r.valor === "76" && r.etiqueta.startsWith("Servicios de limpieza")));
    assert.ok(organismos.some((o) => o.valor === "7001" && o.etiqueta === "Municipalidad de Concepción"));
  });

  test("filtro por organismo", async () => {
    assert.deepEqual((await buscar(sql, { organismo: "7001" })).filas.map((f) => f.codigo), ["1234-56-LE26"]);
    assert.equal((await buscar(sql, { organismo: "no-existe" })).total, 0);
  });

  test("filtro por fecha de cierre: deja la que cierra en 7 días y no la de 14", async () => {
    const enOchoDias = diaChile(new Date(Date.now() + 8 * 86400000));
    const { filas } = await buscar(sql, { cierreHasta: enOchoDias });
    assert.deepEqual(filas.map((f) => f.codigo), ["1234-56-LE26"]);
    // El día de cierre se cuenta completo: con el mismo día del cierre, entra.
    const diaDelCierre = diaChile(new Date(Date.now() + 7 * 86400000));
    assert.deepEqual((await buscar(sql, { cierreHasta: diaDelCierre })).filas.map((f) => f.codigo), ["1234-56-LE26"]);
    // El día anterior al cierre, no.
    const vispera = diaChile(new Date(Date.now() + 6 * 86400000));
    assert.equal((await buscar(sql, { cierreHasta: vispera })).total, 0);
  });

  test("ficha de organismo: cuenta abiertas, total y monto", async () => {
    const o = await obtenerOrganismo(sql, "7001");
    assert.equal(o?.nombre, "Municipalidad de Concepción");
    assert.equal(o?.region, "Región del Biobío");
    assert.equal(o?.total, 1);
    assert.equal(o?.abiertas, 1);
    assert.equal(Number(o?.monto_total), 11900000);
    // El hospital solo tiene una cerrada: aparece en el total, no en abiertas.
    const hospital = await obtenerOrganismo(sql, "7003");
    assert.equal(hospital?.total, 1);
    assert.equal(hospital?.abiertas, 0);
    assert.equal(await obtenerOrganismo(sql, "9999"), null);
  });

  test("ficha de rubro: nombre del segmento UNSPSC y sus categorías", async () => {
    const r = await obtenerRubro(sql, "76");
    assert.ok(r?.nombre.startsWith("Servicios de limpieza"));
    assert.equal(r?.total, 1);
    assert.equal(r?.abiertas, 1);
    assert.ok(r?.categorias.includes("Servicios de aseo y limpieza"));
    assert.equal(await obtenerRubro(sql, "99"), null);
  });

  test("directorio: lista organismos y rubros, y entrega sus códigos al sitemap", async () => {
    const organismos = await listarOrganismos(sql);
    assert.deepEqual(organismos.map((o) => o.codigo).sort(), ["7001", "7002", "7003"]);
    const rubros = await listarRubros(sql);
    assert.deepEqual(rubros.map((r) => r.codigo).sort(), ["47", "72", "76"]);
    const codigos = await codigosDirectorio(sql);
    assert.equal(codigos.organismos.length, 3);
    assert.equal(codigos.rubros.length, 3);
  });

  test("archivos procesados: se registra el mes, y el mismo ETag hace que se salte", async () => {
    assert.equal(await obtenerArchivo(sql, "ordenes", 2026, 12), null, "aún no se procesó");

    // Un mes nuevo siempre se procesa.
    const primera = await revisarMes(sql, "ordenes", 2026, 12, '"0xAAA"');
    assert.equal(primera.procesar, true);
    assert.equal(primera.anterior, null);

    const guardado = await registrarArchivo(sql, {
      fuente: "ordenes", anio: 2026, mes: 12, etag: '"0xAAA"', filas: 304009, registros: 104386,
    });
    assert.equal(guardado.filas, 304009, "bigint vuelve como número, no como texto");
    assert.equal(guardado.registros, 104386);
    assert.equal(guardado.etag, "0xAAA", "el ETag se guarda normalizado");
    assert.ok(guardado.procesadoEn instanceof Date);

    // Mismo ETag: se salta, incluso si el origen lo entrega como ETag débil.
    assert.equal((await revisarMes(sql, "ordenes", 2026, 12, '"0xAAA"')).procesar, false);
    assert.equal((await revisarMes(sql, "ordenes", 2026, 12, 'W/"0xAAA"')).procesar, false);

    // El mes en curso se regenera a diario en el origen: ETag distinto, se procesa.
    const cambiado = await revisarMes(sql, "ordenes", 2026, 12, '"0xBBB"');
    assert.equal(cambiado.procesar, true);
    assert.equal(cambiado.anterior?.filas, 304009, "entrega el registro anterior para poder informar");

    // Sin ETag no hay con qué comparar: se procesa.
    assert.equal((await revisarMes(sql, "ordenes", 2026, 12, null)).procesar, true);

    // La misma fuente y mes no se duplica: se actualiza.
    const reprocesado = await registrarArchivo(sql, {
      fuente: "ordenes", anio: 2026, mes: 12, etag: '"0xBBB"', filas: 304500, registros: 104400,
    });
    assert.equal(reprocesado.filas, 304500);
    assert.ok(reprocesado.procesadoEn >= guardado.procesadoEn);
    assert.equal((await mesesProcesados(sql, "ordenes")).length, 1, "se actualizó la fila, no se agregó otra");
  });

  test("archivos procesados: las fuentes y los meses no se pisan, y salen del más nuevo al más viejo", async () => {
    for (const [anio, mes] of [[2026, 1], [2025, 11], [2026, 3]] as const) {
      await registrarArchivo(sql, { fuente: "licitaciones", anio, mes, etag: `"e-${anio}-${mes}"`, filas: 100 });
    }
    const licitaciones = await mesesProcesados(sql, "licitaciones");
    assert.deepEqual(licitaciones.map((a) => `${a.anio}-${a.mes}`), ["2026-3", "2026-1", "2025-11"]);
    // Lo de órdenes sigue aparte, aunque comparta el mes.
    assert.equal((await mesesProcesados(sql, "ordenes")).length, 1);
    assert.equal(await obtenerArchivo(sql, "licitaciones", 2026, 12), null);
  });

  test("archivos procesados: la base rechaza una fuente o un mes inventados", async () => {
    await assert.rejects(
      () => sql`insert into archivos_procesados (fuente, anio, mes, filas) values ('inventada', 2026, 1, 0)`,
      /check/i,
      "solo valen licitaciones y ordenes",
    );
    await assert.rejects(
      () => sql`insert into archivos_procesados (fuente, anio, mes, filas) values ('ordenes', 2026, 13, 0)`,
      /check/i,
      "el mes 13 no existe (comprobado también contra el origen: da 404)",
    );
  });

  test("agregados de licitaciones: se guardan agregados, reprocesar no duplica y la base no crece con las filas", async () => {
    const enc = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const tabla = (n: number) => {
      async function* filas() {
        for (let i = 0; i < n; i++) yield ["1-1-LE26", "ORG1", "44121500", i % 2 ? "1-9" : "2-7", String(100 + (i % 3) * 100), i === 0 ? "Si" : "No", i === 0 ? "100" : "", "1000"];
      }
      return { columnas: enc, indice: indiceColumnas(enc), filas: filas() };
    };
    await procesarMes(sql, tabla(6), 2026, 1, '"e1"');
    await procesarMes(sql, tabla(6), 2026, 1, '"e1"'); // mismo mes otra vez
    const a = await agregadosDeProducto(sql, "44121500", "ORG1");
    assert.equal(a.length, 1);
    assert.equal(a[0].ofertas, 6);
    assert.equal(a[0].precioMediana, 200);
    assert.equal(a[0].proveedores, 2);
    assert.equal(a[0].porcentajeSobrePresupuestoDeLicitaciones, 10);
    assert.deepEqual(await winRateDeProveedor(sql, "2-7"), { ofertadas: 1, ganadas: 1, tasa: 1 });
    assert.equal((await obtenerArchivo(sql, "licitaciones", 2026, 1))?.filas, 6);
    // Con 600 veces más filas la base guarda lo mismo: una fila por grupo.
    await procesarMes(sql, tabla(3600), 2026, 2);
    const [{ n }] = await sql<{ n: string }[]>`select count(*) as n from agregados_licitaciones where anio = 2026 and mes = 2`;
    assert.equal(Number(n), 1);
  });

  test("página de producto: no publica grupos con menos de 5 ofertas y el sitemap solo lista productos publicables", async () => {
    const enc = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const tabla = (producto: string, n: number) => {
      async function* filas() {
        for (let i = 0; i < n; i++) yield ["2-2-LE26", "ORG9", producto, `1-${i}`, String(100 + i), "No", "", "1000"];
      }
      return { columnas: enc, indice: indiceColumnas(enc), filas: filas() };
    };
    await procesarMes(sql, tabla("55555501", 7), 2026, 3);
    await procesarMes(sql, tabla("55555502", 3), 2026, 4); // otro mes: cada mes se reemplaza entero
    const p = await obtenerProducto(sql, "55555501");
    assert.equal(p?.filas.length, 1);
    assert.equal(p?.filas[0].ofertas, 7);
    assert.equal(p?.filas[0].precioMediana, 103);
    assert.equal(await obtenerProducto(sql, "55555502"), null, "3 ofertas no se publican");
    assert.equal(await obtenerProducto(sql, "no-es-codigo"), null);
    const codigos = await codigosProductos(sql);
    assert.ok(codigos.includes("55555501") && !codigos.includes("55555502"));
  });

  test("panel: trae un precio por producto, prefiere el mismo organismo y no publica con menos de 5 ofertas", async () => {
    const enc = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const tabla = (filasDe: [string, string, number][]) => {
      async function* filas() {
        for (const [organismo, producto, n] of filasDe)
          for (let i = 0; i < n; i++) yield ["2-2-LE26", organismo, producto, `1-${i}`, String(100 + i), "No", "", "1000"];
      }
      return { columnas: enc, indice: indiceColumnas(enc), filas: filas() };
    };
    await procesarMes(sql, tabla([["ORGA", "66666601", 6], ["ORGB", "66666601", 8], ["ORGB", "66666602", 9], ["ORGA", "66666603", 2]]), 2026, 5);
    const detalle = {
      Comprador: { CodigoOrganismo: "ORGA" },
      Items: { Listado: [{ CodigoProducto: 66666601 }, { CodigoProducto: "66666602" }, { CodigoProducto: 66666603 }, { CodigoProducto: "x" }] },
    } as LicitacionApi;
    const ficha = { detalle, fuente: "base" as const, actualizado: null };
    const precios = await preciosDePanel(sql, ficha, "https://www.mercadoeficiente.cl");
    assert.deepEqual(precios.map((p) => [p.producto, p.mismoOrganismo, p.ofertas, p.mes]), [
      ["66666601", true, 6, "2026-05"], // del mismo organismo aunque otro tenga más ofertas
      ["66666602", false, 9, "2026-05"], // solo hay de otro organismo
    ]); // 66666603 tiene 2 ofertas: no se publica; "x" no es un código
    assert.equal(precios[0].url, "https://www.mercadoeficiente.cl/producto/66666601");
    assert.equal(armarPanel("2-2-LE26", ficha, "https://www.mercadoeficiente.cl", precios).precios.length, 2);
    assert.deepEqual(armarPanel("2-2-LE26", ficha, "https://www.mercadoeficiente.cl").precios, []);
  });

  // ─── Mi lista de hoy (Fase 7, paso 3) ───
  //
  // Estado de la base al llegar acá: 1234-56-LE26 abierta (aseo, Biobío, ORG
  // 7001, $11.900.000, ítem 76111501, cierra en 7 días), 2222-10-LP26 abierta
  // (construcción, Valparaíso, 7002, $95.000.000, cierra en 14 días) y
  // 3333-5-L126 cerrada (aseo, Biobío, 7003, $900.000).

  const perfilDe = (cambios: Partial<PerfilLocal>): PerfilLocal => ({ ...perfilVacio(), ...cambios });
  const lista = (perfil: PerfilLocal, cambios: Partial<FiltrosLista> = {}) =>
    armarLista(sql, perfil, { ...FILTROS_POR_DEFECTO, ...cambios }, "https://www.mercadoeficiente.cl");

  test("mi lista: cada parte del perfil suma sus puntos y el total se puede auditar", async () => {
    const soloPalabra = await lista(perfilDe({ palabras: ["aseo"] }));
    assert.deepEqual(soloPalabra.items.map((i) => i.codigo), ["1234-56-LE26"], "la cerrada no entra en 'abiertas'");
    assert.equal(soloPalabra.items[0].calce, 45, "solo la parte de producto, que vale 45");
    assert.deepEqual(soloPalabra.items[0].calzaron, ["aseo"]);

    // Cada parte que se agrega al perfil suma lo suyo, y nada más.
    const conRegion = await lista(perfilDe({ palabras: ["aseo"], region: "Región del Biobío" }));
    assert.equal(conRegion.items[0].calce, 65, "45 de producto + 20 de territorio");

    const conRubro = await lista(perfilDe({ palabras: ["aseo"], region: "Región del Biobío", rubros: ["76"] }));
    assert.equal(conRubro.items[0].calce, 85, "+20 de rubro");

    const todo = await lista(perfilDe({ palabras: ["aseo"], region: "Región del Biobío", rubros: ["76"], montoMin: 1000000 }));
    assert.equal(todo.items[0].calce, 100, "+15 de monto: el calce perfecto llega a 100");
    // El porqué de cada parte viaja con el ítem: la pantalla no inventa texto.
    assert.deepEqual(todo.items[0].partes.map((p) => p.parte), ["producto", "rubro", "territorio", "monto", "exigencias"]);
    assert.ok(todo.items[0].partes.every((p) => p.porque.length > 0));
    assert.match(todo.items[0].partes[2].porque, /Biobío/);
    assert.equal(todo.items[0].url, "https://www.mercadoeficiente.cl/licitacion/1234-56-LE26");
  });

  test("mi lista: solo el rubro, sin palabras, también arma la lista", async () => {
    const porRubro = await lista(perfilDe({ rubros: ["72"] }));
    assert.deepEqual(porRubro.items.map((i) => i.codigo), ["2222-10-LP26"]);
    assert.equal(porRubro.items[0].calce, 20, "20 de rubro y nada más: no puso palabras");
  });

  test("mi lista: cada filtro reduce el conjunto", async () => {
    const perfil = perfilDe({ palabras: ["aseo", "construccion"], region: "Región del Biobío" });

    const todas = await lista(perfil, { estado: "todas" });
    assert.deepEqual(todas.items.map((i) => i.codigo).sort(), ["1234-56-LE26", "2222-10-LP26", "3333-5-L126"]);
    assert.equal(todas.total, 3);

    const abiertas = await lista(perfil);
    assert.equal(abiertas.coinciden, 2, "el estado deja fuera la cerrada");

    const estaSemana = await lista(perfil, { cierre: "semana" });
    assert.deepEqual(estaSemana.items.map((i) => i.codigo), ["1234-56-LE26"], "la que cierra en 14 días no es de esta semana");

    const hoy = await lista(perfil, { cierre: "hoy" });
    assert.equal(hoy.coinciden, 0, "ninguna cierra hoy");

    // Con dos palabras y una sola que calza, el producto da 36 de 45; las de
    // Biobío suman además los 20 del territorio y llegan a 56.
    const exigente = await lista(perfil, { estado: "todas", minCalce: 50 });
    assert.deepEqual(exigente.items.map((i) => i.codigo).sort(), ["1234-56-LE26", "3333-5-L126"]);
    assert.equal(exigente.items[0].calce, 56);
    assert.equal((await lista(perfil, { estado: "todas", minCalce: 90 })).coinciden, 0);

    const conTexto = await lista(perfil, { estado: "todas", q: "sede social" });
    assert.deepEqual(conTexto.items.map((i) => i.codigo), ["2222-10-LP26"]);
  });

  test("mi lista: una palabra de exclusión saca la compra y lo dice", async () => {
    // "Obra menor con financiamiento FNDR" es la descripción de 2222-10-LP26.
    const perfil = perfilDe({ palabras: ["aseo", "construccion"], excluir: ["obra"] });
    const r = await lista(perfil, { estado: "todas" });
    assert.equal(r.excluidas, 1);
    assert.ok(!r.items.some((i) => i.codigo === "2222-10-LP26"), "la excluida no aparece en la lista");
    assert.equal(r.total, 3, "el total sigue contando las candidatas de la consulta");
  });

  test("mi lista: el orden es el que se pidió", async () => {
    const perfil = perfilDe({ palabras: ["aseo", "construccion"], region: "Región del Biobío" });
    const porMonto = await lista(perfil, { estado: "todas", orden: "monto" });
    assert.deepEqual(porMonto.items.map((i) => i.codigo), ["2222-10-LP26", "1234-56-LE26", "3333-5-L126"]);

    const porCierre = await lista(perfil, { estado: "todas", orden: "cierre" });
    assert.deepEqual(porCierre.items.map((i) => i.codigo), ["3333-5-L126", "1234-56-LE26", "2222-10-LP26"]);

    const porCalce = await lista(perfil, { estado: "todas", orden: "calce" });
    assert.deepEqual(porCalce.items.map((i) => i.calce), [56, 56, 36], "de mayor a menor, y el código desempata");
    assert.deepEqual(porCalce.items.map((i) => i.codigo), ["1234-56-LE26", "3333-5-L126", "2222-10-LP26"]);
  });

  test("mi lista: pagina con el tope pedido y cuenta las facetas", async () => {
    const perfil = perfilDe({ palabras: ["aseo", "construccion"] });
    const pagina1 = await lista(perfil, { estado: "todas", orden: "monto", porPagina: 1 });
    assert.equal(pagina1.items.length, 1);
    assert.equal(pagina1.paginas, 3);
    assert.equal(pagina1.coinciden, 3);
    assert.deepEqual(pagina1.items.map((i) => i.codigo), ["2222-10-LP26"]);

    const pagina3 = await lista(perfil, { estado: "todas", orden: "monto", porPagina: 1, pagina: 3 });
    assert.deepEqual(pagina3.items.map((i) => i.codigo), ["3333-5-L126"]);

    const vacia = await lista(perfil, { estado: "todas", porPagina: 1, pagina: 9 });
    assert.deepEqual(vacia.items, [], "una página que no existe viene vacía, no falla");

    const todo = await lista(perfil, { estado: "todas" });
    assert.ok(todo.facetas.regiones.some((f) => f.valor === "Región del Biobío" && f.cantidad === 2));
    assert.ok(todo.facetas.regiones.some((f) => f.valor === "Región de Valparaíso" && f.cantidad === 1));
    assert.ok(todo.facetas.organismos.some((f) => f.valor === "7001" && f.etiqueta === "Municipalidad de Concepción"));
    assert.ok(todo.facetas.rubros.some((f) => f.valor === "76" && f.cantidad === 1));
    assert.equal(todo.facetas.cierre.find((f) => f.valor === "semana")?.cantidad, 2, "la cerrada y la de 7 días");
    assert.equal(todo.facetas.calce.find((f) => f.valor === "1")?.cantidad, 3);

    // Lo que promete la faceta tiene que ser lo que entrega el filtro: la
    // cuenta y la consulta deben usar la misma regla de día de cierre. Antes
    // no la usaban, y la faceta decía 27 donde el filtro daba 0.
    for (const cierre of CIERRES) {
      const prometido = todo.facetas.cierre.find((f) => f.valor === cierre)?.cantidad;
      const entregado = (await lista(perfil, { estado: "todas", cierre })).coinciden;
      assert.equal(entregado, prometido, `la faceta "${cierre}" promete ${prometido} y el filtro da ${entregado}`);
    }
  });

  test("mi lista: el monto esperado y la competencia salen de la historia, y no se publican con menos de 5 ofertas", async () => {
    const enc = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const tabla = (n: number) => {
      async function* filas() {
        for (let i = 0; i < n; i++)
          yield ["1234-56-LE26", "7001", "76111501", `1-${i}`, "500000", i === 0 ? "Si" : "No", i === 0 ? "6000000" : "", "11900000"];
      }
      return { columnas: enc, indice: indiceColumnas(enc), filas: filas() };
    };
    const perfil = perfilDe({ palabras: ["aseo"] });

    // Antes de que haya historia, los dos números vienen nulos y se dice por qué.
    const sinHistoria = await lista(perfil);
    assert.equal(sinHistoria.items[0].montoEsperado, null);
    assert.equal(sinHistoria.items[0].oferentesEsperados, null);

    // Con 4 ofertas sigue sin publicarse: la regla de los 5 es la misma de /producto.
    await procesarMes(sql, tabla(4), 2026, 6);
    const pocas = await lista(perfil);
    assert.equal(pocas.items[0].observaciones, 4);
    assert.equal(pocas.items[0].montoEsperado, null, "4 ofertas no alcanzan para publicar");

    // Con 6, sí. Cada mes se reemplaza entero, así que quedan 6 y no 10.
    await procesarMes(sql, tabla(6), 2026, 6);
    const conHistoria = await lista(perfil);
    const item = conHistoria.items[0];
    assert.equal(item.observaciones, 6);
    assert.equal(item.montoEsperado, 6000000, "lo adjudicado dividido por las licitaciones del grupo");
    assert.equal(item.oferentesEsperados, 6);
    // conviene = calce × monto esperado ÷ oferentes esperados.
    assert.equal(item.conviene, (45 / 100) * (6000000 / 6));

    // Y con eso el orden "conviene" pone adelante la que tiene historia.
    const porConviene = await lista(perfilDe({ palabras: ["aseo", "construccion"] }), { orden: "conviene" });
    assert.deepEqual(porConviene.items.map((i) => i.codigo), ["1234-56-LE26", "2222-10-LP26"]);
    // La que no tiene historia no se castiga con un cero: queda con el calce solo.
    assert.equal(porConviene.items[1].montoEsperado, null);
  });

  test("mi lista: un perfil vacío no filtra nada y las opciones del formulario salen de la base", async () => {
    const todo = await lista(perfilVacio(), { estado: "todas" });
    assert.equal(todo.total, 3, "sin palabras ni rubros, la lista es todo lo que hay");
    assert.ok(todo.items.every((i) => i.calce === 0), "y nada calza, porque el perfil no dice nada");

    const { regiones, rubros } = await opcionesDePerfil(sql);
    assert.ok(regiones.some((r) => r.valor === "Región del Biobío" && r.cantidad === 2));
    assert.ok(rubros.some((r) => r.valor === "76" && r.etiqueta.startsWith("Servicios de limpieza")));
  });

  test("mi lista: texto con sintaxis rara no rompe la consulta", async () => {
    const perfil = perfilDe({ palabras: ["'); drop table licitaciones; --", 'comillas "raras"'] });
    const r = await lista(perfil, { estado: "todas", q: "'); drop table items; --" });
    assert.equal(r.coinciden, 0);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from licitaciones`;
    assert.equal(n, 3, "las tablas siguen ahí");
  });
});
