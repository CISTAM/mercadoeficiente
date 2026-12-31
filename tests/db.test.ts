// Pruebas contra Postgres real. En CI la base la da el servicio `postgres` del
// workflow; si falta DATABASE_URL en CI, la prueba FALLA (no se salta).
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { armarPanel, preciosDePanel } from "../lib/panel.ts";
import { codigosProductos, obtenerProducto } from "../lib/producto.ts";
import { agregadosDeProducto, procesarMes, winRateDeProveedor } from "../lib/agregadosLicitaciones.ts";
import { indiceColumnas } from "../lib/datosAbiertos.ts";
import { mesesProcesados, obtenerArchivo, registrarArchivo, revisarMes } from "../lib/archivos.ts";
import { cargarHistorico } from "../lib/cargaHistorica.ts";
import { comoCompra, ganaElMasBaratoEnElMercado, rangoDeAdjudicacion } from "../lib/competencia.ts";
import { competidoresDeProveedor, comprasAgilesGanadas, historialDeProveedor, organismosDeProveedor, resumenCompraAgil, resumenDeProveedor } from "../lib/proveedor.ts";
import { procesarMesOrdenes } from "../lib/agregadosOrdenes.ts";
import { buscar, obtenerLicitacion, opcionesFiltros } from "../lib/busqueda.ts";
import { obtenerFicha } from "../lib/ficha.ts";
import { armarLista, CIERRES, FILTROS_POR_DEFECTO, opcionesDePerfil, type FiltrosLista } from "../lib/lista.ts";
import { perfilVacio, type PerfilLocal } from "../lib/perfil.ts";
import { cerrarDb, db, type Sql } from "../lib/db.ts";
import { codigosDirectorio, listarOrganismos, listarRubros, nombresDeOrganismos, obtenerOrganismo, obtenerRubro } from "../lib/directorio.ts";
import { diaChile } from "../lib/fechas.ts";
import { consultasUsadasHoy, ejecutarIngesta } from "../lib/ingesta.ts";
import { ejecutarIngestaCompraAgil } from "../lib/ingestaCompraAgil.ts";
import { obtenerCompraAgil } from "../lib/compraAgil.ts";
import { panelDeCompraAgil } from "../lib/panel.ts";
import type { LicitacionApi } from "../lib/mercadoPublico.ts";
import { migrar } from "../scripts/migrar.ts";
import { apiFalsa, compraAgilFalsa, detalles, itemCA, itemListado } from "./datos-prueba.ts";

const hayBase = Boolean(process.env.DATABASE_URL);
if (!hayBase && process.env.CI) throw new Error("Falta DATABASE_URL en CI: el servicio postgres no está configurado.");

describe("base de datos", { skip: hayBase ? false : "sin DATABASE_URL (en local)" }, () => {
  let sql: Sql;
  const ticket = "ticket-de-prueba";

  before(async () => {
    sql = db();
    await sql.unsafe("drop schema public cascade; create schema public;");
    const aplicadas = await migrar(sql);
    assert.deepEqual(aplicadas, ["001_inicial.sql", "002_archivos_procesados.sql", "003_agregados_licitaciones.sql", "004_presupuesto_licitaciones.sql", "005_agregados_ordenes.sql", "006_compras_agiles.sql", "007_ofertas.sql", "008_presupuesto_en_ofertas.sql", "009_organismos.sql", "010_compras_ganadas.sql"]);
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

  test("presupuesto: con 2 consultas pide 1 detalle, el de la abierta que cierra antes", async () => {
    const r = await ejecutarIngesta({ ...opciones(), presupuesto: 2 });
    assert.equal(r.consultas, 2);
    assert.equal(r.nuevas, 3);
    assert.equal(r.detalladas, 1);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from licitaciones where detalle is not null`;
    assert.equal(n, 1);
    // Con el presupuesto justo se gasta en lo único que el sitio puede mostrar
    // como abierto: cierra en 7 días. La cerrada hace 2 queda para después,
    // aunque su fecha de cierre sea la más próxima en términos absolutos.
    assert.ok(await obtenerLicitacion(sql, "1234-56-LE26").then((l) => l?.detalle));
    assert.ok(!(await obtenerLicitacion(sql, "3333-5-L126").then((l) => l?.detalle)));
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

  test("un 429 pasajero no corta la corrida: espera, reintenta y sigue", async () => {
    await sql`update licitaciones set detalle_en = null`;
    let n = 0;
    fallo = null;
    // Solo falla el primer detalle; el reintento del mismo código ya pasa.
    const apiPasajera = apiFalsa({
      listado: () => listado,
      detalles: () => datos,
      fallarCon: () => (++n === 2 ? 429 : null),
    });
    const r = await ejecutarIngesta({
      sql,
      ticket,
      fetch: apiPasajera.fetch,
      pausaMs: 0,
      esperaReintentoMs: 0,
    });
    assert.equal(r.cortadaPor, null, "un 429 suelto no debe cortar");
    assert.equal(r.esperas, 1);
    assert.equal(r.errores, 1);
    assert.equal(r.detalladas, 3, "las tres se detallan igual");
  });

  test("un 429 que persiste corta la corrida tras agotar los reintentos", async () => {
    await sql`update licitaciones set detalle_en = null`;
    let n = 0;
    fallo = null;
    const api429 = apiFalsa({
      listado: () => listado,
      detalles: () => datos,
      fallarCon: () => (++n > 1 ? 429 : null),
    });
    const r = await ejecutarIngesta({
      sql,
      ticket,
      fetch: api429.fetch,
      pausaMs: 0,
      reintentos: 2,
      esperaReintentoMs: 0,
    });
    // 1 listado + el primer intento + 2 reintentos, todos del mismo código.
    assert.equal(r.consultas, 4);
    assert.equal(r.esperas, 2);
    assert.equal(r.detalladas, 0);
    assert.match(r.cortadaPor ?? "", /429/);
    await ejecutarIngesta(opciones());
  });

  test("un código cuyo detalle la API nunca entrega no bloquea a los demás", async () => {
    await sql`update licitaciones set detalle_en = null`;
    fallo = null;
    // Pasó de verdad con 643-57-LE26: 500 en los cuatro intentos. Como la cola
    // pide primero las que no tienen detalle, cortaba todas las corridas.
    const apiRota = apiFalsa({
      listado: () => listado,
      detalles: () => datos,
      fallarCon: (url) => (url.searchParams.get("codigo") === "2222-10-LP26" ? 500 : null),
    });
    const r = await ejecutarIngesta({
      sql,
      ticket,
      fetch: apiRota.fetch,
      pausaMs: 0,
      esperaReintentoMs: 0,
    });
    assert.equal(r.cortadaPor, null, "un código roto no debe cortar la corrida");
    assert.equal(r.saltadas, 1);
    assert.equal(r.detalladas, 2, "las otras dos se detallan igual");
    const [{ marcada }] = await sql<{ marcada: boolean }[]>`
      select detalle_en is not null as marcada from licitaciones where codigo = '2222-10-LP26'`;
    assert.ok(marcada, "la saltada queda marcada para no pedirla en cada corrida");
    // Se restaura para las pruebas de búsqueda.
    await sql`update licitaciones set detalle_en = null`;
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
    await procesarMes(sql, tabla("55555503", 7), 2026, 5); // publicable, pero sin nombre en `items`
    // El nombre del organismo vive en `organismos` (lo deja la carga histórica)
    // y NO en `licitaciones`, que solo trae lo vigente de la API. La página
    // tiene que encontrarlo igual: antes buscaba solo en `licitaciones` y
    // mostraba "Organismo ORG9".
    await sql`insert into organismos (codigo, nombre) values ('ORG9', 'MUNICIPALIDAD DE PRUEBA')
              on conflict (codigo) do update set nombre = excluded.nombre`;
    // Solo 55555501 tiene nombre de producto: lo deja la ingesta por API.
    await sql`
      insert into licitaciones (codigo, nombre, codigo_estado, estado, visto_en_listado)
      values ('2-2-LE26', 'Licitación de prueba', 5, 'Publicada', now())
      on conflict (codigo) do nothing`;
    await sql`
      insert into items (codigo_licitacion, correlativo, codigo_producto, nombre_producto, cantidad, unidad)
      values ('2-2-LE26', 1, '55555501', 'Resmas de papel', 10, 'Caja')`;

    const p = await obtenerProducto(sql, "55555501");
    assert.equal(p?.filas.length, 1);
    assert.equal(p?.filas[0].ofertas, 7);
    assert.equal(p?.filas[0].precioMediana, 103);
    assert.equal(p?.nombre, "Resmas de papel");
    assert.equal(p?.filas[0].organismoNombre, "MUNICIPALIDAD DE PRUEBA", "el nombre sale de `organismos`");
    assert.equal(await obtenerProducto(sql, "55555502"), null, "3 ofertas no se publican");
    assert.equal(await obtenerProducto(sql, "no-es-codigo"), null);

    // Sin nombre, la página existe pero no se ofrece: su título sería el código
    // pelado, y miles así son contenido de poco valor (ver PLAN.md, sección 7).
    assert.ok(await obtenerProducto(sql, "55555503"), "sin nombre la página igual responde");
    const codigos = await codigosProductos(sql);
    assert.ok(codigos.includes("55555501"), "con nombre entra al sitemap");
    assert.ok(!codigos.includes("55555503"), "sin nombre no entra al sitemap");
    assert.ok(!codigos.includes("55555502"), "con pocas ofertas no entra al sitemap");

    // La licitación y el organismo se borran al terminar: las pruebas comparten
    // una sola base, y varias de más abajo cuentan cuántas licitaciones hay.
    // Dejarlas puestas hace fallar a esas, no a esta.
    await sql`delete from licitaciones where codigo = '2-2-LE26'`; // arrastra sus `items`
    await sql`delete from organismos where codigo = 'ORG9'`;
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

  // ─── Compra Ágil ─────────────────────────────────────────────────────────

  describe("ingesta de Compra Ágil", () => {
    const abiertas = (n: number) => compraAgilFalsa({ total: n });

    const limpiar = async () => {
      await sql`delete from compras_agiles`;
      await sql`update consultas_api set usadas = 0, usadas_compra_agil = 0`;
    };

    test("recorre el listado entero, página por página, y guarda lo que trae", async () => {
      await limpiar();
      const api = abiertas(23);
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 100 });
      // 23 compras a 50 por página son una sola página; el presupuesto que
      // sobra se va en detalles, que la API falsa no conoce.
      assert.equal(r.paginas, 1);
      assert.equal(r.enListado, 23);
      assert.equal(r.nuevas, 23);
      const [{ cuenta }] = await sql<{ cuenta: number }[]>`select count(*)::int as cuenta from compras_agiles`;
      assert.equal(cuenta, 23);
      const [fila] = await sql<{ region: string; fecha_cierre: Date; estado: string }[]>`
        select region, fecha_cierre, estado from compras_agiles limit 1`;
      assert.equal(fila.estado, "publicada");
      assert.equal(fila.region, "Región del Libertador General Bernardo O´Higgins");
      // La hora del cierre no se corrió: 13:00 UTC es 13:00 UTC.
      assert.equal(fila.fecha_cierre.toISOString(), "2026-12-29T13:00:00.000Z");
    });

    test("más de una página: pide las que hagan falta y no una de más", async () => {
      await limpiar();
      const api = abiertas(120);
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 100 });
      assert.equal(r.paginas, 3, "120 a 50 por página son 3 páginas");
      assert.equal(r.enListado, 120);
      const paginas = api.llamadas.filter((l) => !l.url.pathname.match(/\/compra-agil\/.+/));
      assert.equal(paginas.length, 3, "ni una consulta de listado de más");
    });

    test("el presupuesto corta el listado y lo dice, en vez de creer que terminó", async () => {
      await limpiar();
      const api = abiertas(500);
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 3 });
      assert.equal(r.consultas, 3);
      assert.equal(r.paginas, 3);
      assert.match(r.cortadaPor ?? "", /presupuesto/);
      assert.equal(r.enListado, 150);
    });

    test("el detalle trae los productos y se puede volver a guardar sin duplicarlos", async () => {
      await limpiar();
      const codigo = "1000-1-COT26";
      const conProductos = itemCA(codigo, {
        descripcion: "Construcción de estructura metálica",
        productos_solicitados: [
          { codigo_producto: 80111618, nombre: "Servicios temporales", cantidad: 5, unidad_medida: "EA" },
          { codigo_producto: 72102900, nombre: "Mantención", cantidad: 1, unidad_medida: "UN" },
        ],
      });
      const api = compraAgilFalsa({ total: 1, detalles: { [codigo]: conProductos } });
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      assert.equal(r.detalladas, 1);
      assert.equal(r.productos, 2);
      const [fila] = await sql<{ descripcion: string; detalle_en: Date | null }[]>`
        select descripcion, detalle_en from compras_agiles where codigo = ${codigo}`;
      assert.equal(fila.descripcion, "Construcción de estructura metálica");
      assert.notEqual(fila.detalle_en, null);
      const rubros = await sql<{ rubro: string }[]>`
        select left(codigo_producto, 2) as rubro from compras_agiles_productos
        where codigo_compra = ${codigo} order by correlativo`;
      assert.deepEqual(rubros.map((f) => f.rubro), ["80", "72"], "el rubro sale de los dos primeros dígitos");

      // Segunda corrida: ya tiene detalle, así que no lo vuelve a pedir.
      const r2 = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      assert.equal(r2.detalladas, 0, "no se gasta cuota en lo que ya está");
      const [{ cuenta }] = await sql<{ cuenta: number }[]>`
        select count(*)::int as cuenta from compras_agiles_productos where codigo_compra = ${codigo}`;
      assert.equal(cuenta, 2, "los productos se reemplazan, no se acumulan");
    });

    test("obtenerCompraAgil arma el panel que la extensión pinta", async () => {
      // Sin esto, el endpoint del panel consultaba la API de LICITACIONES para
      // un código -COT y devolvía 502 en toda ficha de Compra Ágil. Verificado
      // contra producción antes del arreglo: 2407-799-COT26 daba 502 y estaba
      // guardada desde hacía días.
      const codigo = "2000-7-COT26";
      const api = compraAgilFalsa({
        total: 1,
        detalles: {
          [codigo]: itemCA(codigo, {
            productos_solicitados: [
              { codigo_producto: 80111618, nombre: "Servicios temporales", cantidad: 3, unidad_medida: "EA" },
            ],
          }),
        },
        item: () => itemCA(codigo),
      });
      await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });

      const leida = await obtenerCompraAgil(sql, codigo);
      assert.ok(leida, "la compra ágil guardada tiene que poder leerse");
      // Postgres devuelve `numeric` como string: si esto vuelve a fallar, el
      // JSON del panel sale con "6000000" entre comillas.
      assert.equal(typeof leida.compra.monto_disponible, "number");
      assert.equal(leida.productos.length, 1);
      assert.equal(typeof leida.productos[0].cantidad, "number");

      const p = panelDeCompraAgil(leida.compra, leida.productos, "https://ejemplo.cl");
      assert.equal(p.codigo, codigo);
      assert.equal(p.compraAgil, true, "la extensión lo rotula distinto que una licitación");
      // El monto es el DISPONIBLE, un tope: no se desglosa IVA porque la fuente
      // no dice si lo incluye.
      assert.equal(p.montoNeto, null);
      assert.equal(p.items.length, 1);
      // Una compra ágil no publica a quién se le adjudicó cada producto.
      assert.equal(p.items[0].adjudicadoA, null);
      assert.equal(p.fuente, "base", "no consulta la API: solo lee lo guardado");
    });

    test("una compra ágil que no está devuelve null, no una excepción", async () => {
      assert.equal(await obtenerCompraAgil(sql, "9999-99-COT26"), null);
    });

    test("un cambio de estado hace que el detalle se vuelva a pedir", async () => {
      await limpiar();
      const codigo = "1000-1-COT26";
      const api = compraAgilFalsa({ total: 1, detalles: { [codigo]: itemCA(codigo) } });
      await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      const [antes] = await sql<{ detalle_en: Date | null }[]>`select detalle_en from compras_agiles where codigo = ${codigo}`;
      assert.notEqual(antes.detalle_en, null);

      const cerrada = compraAgilFalsa({
        total: 1,
        item: () => itemCA(codigo, { estado: { id_estado: 3, codigo: "cerrada", glosa: "Cerrada" } }),
      });
      // Solo el listado: con 1 consulta no alcanza a pedir el detalle.
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: cerrada.fetch, pausaMs: 0, presupuesto: 1 });
      assert.equal(r.nuevas, 0, "es la misma compra, no una nueva");
      const [despues] = await sql<{ detalle_en: Date | null; estado: string }[]>`
        select detalle_en, estado from compras_agiles where codigo = ${codigo}`;
      assert.equal(despues.estado, "cerrada");
      assert.equal(despues.detalle_en, null, "cambió de estado: hay que mirarla de nuevo");
    });

    test("la que desaparece del listado de abiertas se marca para refrescar", async () => {
      await limpiar();
      const api = compraAgilFalsa({ total: 2, detalles: { "1000-1-COT26": itemCA("1000-1-COT26"), "1001-1-COT26": itemCA("1001-1-COT26") } });
      await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      const detalladas = await sql<{ codigo: string }[]>`select codigo from compras_agiles where detalle_en is not null order by codigo`;
      assert.equal(detalladas.length, 2);

      // Ahora solo aparece una: la otra cerró y hay que dejar de ofrecerla.
      const soloUna = compraAgilFalsa({ total: 1, item: () => itemCA("1000-1-COT26") });
      await ejecutarIngestaCompraAgil({ sql, ticket, fetch: soloUna.fetch, pausaMs: 0, presupuesto: 1 });
      const [fuera] = await sql<{ detalle_en: Date | null }[]>`select detalle_en from compras_agiles where codigo = ${"1001-1-COT26"}`;
      assert.equal(fuera.detalle_en, null);
    });

    test("la cuota se cuenta aparte de la de licitaciones y respeta el techo común", async () => {
      await limpiar();
      const api = abiertas(10);
      await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 4 });
      const hoy = diaChile(new Date());
      const [fila] = await sql<{ usadas: number; usadas_compra_agil: number }[]>`
        select usadas, usadas_compra_agil from consultas_api where dia = ${hoy}::date`;
      assert.equal(fila.usadas, 0, "la columna de licitaciones no se toca");
      assert.equal(fila.usadas_compra_agil, 4);

      // El techo compartido manda aunque el tope propio de Compra Ágil sobre.
      await sql`update consultas_api set usadas = 9000 where dia = ${hoy}::date`;
      const r = await ejecutarIngestaCompraAgil({
        sql,
        ticket,
        fetch: api.fetch,
        pausaMs: 0,
        presupuesto: 50,
        limiteDiario: 1500,
        topeCombinado: 9000,
      });
      assert.equal(r.consultas, 0);
      assert.match(r.cortadaPor ?? "", /techo compartido/);
    });

    test("el límite diario propio corta aunque haya techo de sobra", async () => {
      await limpiar();
      const api = abiertas(10);
      const r = await ejecutarIngestaCompraAgil({
        sql,
        ticket,
        fetch: api.fetch,
        pausaMs: 0,
        presupuesto: 50,
        limiteDiario: 0,
      });
      assert.equal(r.consultas, 0);
      assert.match(r.cortadaPor ?? "", /límite diario/);
    });

    test("un 429 corta la corrida en vez de seguir gastando cuota", async () => {
      await limpiar();
      // El listado pasa y los detalles dan 429: así se ve que corta al primero
      // en vez de quemar el presupuesto entero en consultas que ya sabemos que
      // van a fallar.
      const api = compraAgilFalsa({
        total: 5,
        detalles: Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`${1000 + i}-1-COT26`, itemCA(`${1000 + i}-1-COT26`)])),
        fallarCon: (url) => (/\/compra-agil\/.+/.test(url.pathname) ? { status: 429, mensaje: "Límite diario alcanzado" } : null),
      });
      const r = await ejecutarIngestaCompraAgil({ sql, ticket, fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      assert.equal(r.paginas, 1, "el listado sí pasó");
      assert.equal(r.enListado, 5);
      assert.equal(r.errores, 1, "corta al primero, no insiste");
      assert.match(r.cortadaPor ?? "", /429/);
      assert.ok(r.consultas < 10, "no se gastó el presupuesto entero en errores");
    });

    test("sin ticket válido la corrida se corta y lo dice", async () => {
      await limpiar();
      const api = abiertas(5);
      const r = await ejecutarIngestaCompraAgil({ sql, ticket: "otro", fetch: api.fetch, pausaMs: 0, presupuesto: 10 });
      assert.equal(r.paginas, 0);
      assert.equal(r.errores, 1);
      assert.match(r.cortadaPor ?? "", /401/);
    });
  });

  // ─── Mi lista de hoy, con las dos familias (Fase 7, paso 6) ──────────────
  //
  // Va al final a propósito: estas pruebas escriben sus propias compras ágiles y
  // se apoyan en las tres licitaciones de más arriba (1234-56-LE26 aseo/Biobío
  // abierta, 2222-10-LP26 construcción/Valparaíso abierta, 3333-5-L126 cerrada).
  describe("mi lista con Compra Ágil", () => {
    // O'Higgins tal cual lo escribe cada API: la v1 con apóstrofo recto y la v2
    // con un acento agudo suelto. Verificado el 2026-12-27; es el caso que hace
    // falta normalizar o la lista miente.
    const OHIGGINS_V1 = "Región del Libertador General Bernardo O'Higgins";
    const OHIGGINS_V2 = "Región del Libertador General Bernardo O´Higgins";

    before(async () => {
      await sql`delete from compras_agiles`;
      // Una abierta que calza con "aseo", en O'Higgins, en segundo llamado y con
      // su detalle ya traído.
      await sql`
        insert into compras_agiles (codigo, nombre, descripcion, id_estado, estado, organismo_nombre, organismo_rut,
                                    region_codigo, region, monto_disponible, moneda, llamado, total_ofertas,
                                    plazo_entrega_dias, fecha_publicacion, fecha_cierre, detalle_en, visto_en_listado)
        values ('5001-1-COT26', 'Aseo y mantención de oficinas municipales', 'Servicio de aseo mensual',
                1, 'publicada', 'Municipalidad de Rancagua', '69.080.100-2',
                6, ${OHIGGINS_V2}, 5000000, 'CLP', 2, 3, 5, now() - interval '2 days',
                now() + interval '3 days', now(), now())`;
      await sql`
        insert into compras_agiles_productos (codigo_compra, correlativo, codigo_producto, nombre_producto, cantidad, unidad)
        values ('5001-1-COT26', 1, '76111501', 'Servicio de limpieza de oficinas', 1, 'Global')`;

      // Una abierta sin detalle todavía: del listado solo llega el nombre, así
      // que no tiene ni descripción ni productos.
      await sql`
        insert into compras_agiles (codigo, nombre, id_estado, estado, organismo_nombre, organismo_rut,
                                    region_codigo, region, monto_disponible, moneda, llamado,
                                    fecha_publicacion, fecha_cierre, visto_en_listado)
        values ('5002-1-COT26', 'Aseo de dependencias del consultorio', 1, 'publicada',
                'Servicio de Salud Metropolitano', '61.608.100-9', 13, 'Región Metropolitana de Santiago',
                800000, 'CLP', 1, now() - interval '1 day', now() + interval '10 days', now())`;

      // Y una cerrada, que no debe aparecer con el estado por defecto.
      await sql`
        insert into compras_agiles (codigo, nombre, id_estado, estado, organismo_nombre, region, monto_disponible,
                                    moneda, llamado, total_ofertas, fecha_cierre, detalle_en, visto_en_listado)
        values ('5003-1-COT26', 'Aseo de bodegas', 3, 'cerrada', 'Municipalidad de Rancagua',
                ${OHIGGINS_V2}, 1200000, 'CLP', 1, 11, now() - interval '1 day', now(), now())`;
    });

    test("la compra ágil abierta entra en la misma lista y la fila dice cuál es cuál", async () => {
      const r = await lista(perfilDe({ palabras: ["aseo"] }));
      assert.deepEqual(
        r.items.map((i) => i.codigo).sort(),
        ["1234-56-LE26", "5001-1-COT26", "5002-1-COT26"],
        "las dos abiertas de Compra Ágil y la licitación de aseo; la compra ágil cerrada no",
      );
      assert.equal(r.total, 3, "el total suma las candidatas de las dos tablas");

      const agil = r.items.find((i) => i.codigo === "5001-1-COT26")!;
      const licitacion = r.items.find((i) => i.codigo === "1234-56-LE26")!;
      assert.equal(agil.tipo, "compra-agil");
      assert.equal(licitacion.tipo, "licitacion");

      // Lo que cada familia publica va en su propio campo, y el de la otra viene
      // en null: un tope de gasto no se puede leer como un monto estimado.
      assert.equal(agil.montoEstimado, null);
      assert.equal(agil.montoDisponible, "5000000");
      assert.equal(licitacion.montoDisponible, null);
      assert.equal(licitacion.montoEstimado, "11900000");

      // Cotizaciones de verdad contra competencia esperada: no son lo mismo.
      assert.equal(agil.cotizaciones, 3);
      assert.equal(agil.oferentesEsperados, null);
      assert.equal(licitacion.cotizaciones, null);

      assert.equal(agil.llamado, 2, "segundo llamado");
      assert.equal(agil.plazoEntregaDias, 5);
      assert.equal(licitacion.llamado, null, "una licitación tiene etapas, no llamados");

      // El estado se muestra igual en las dos familias aunque la API v2 lo mande
      // en minúsculas.
      assert.equal(agil.estado, "Publicada");

      // Y la compra ágil no finge una ficha que todavía no existe.
      assert.equal(agil.url, null);
      assert.equal(licitacion.url, "https://www.mercadoeficiente.cl/licitacion/1234-56-LE26");
    });

    test("el filtro por tipo deja una sola familia, y la cuenta cuadra", async () => {
      const perfil = perfilDe({ palabras: ["aseo"] });

      const soloLicitaciones = await lista(perfil, { tipo: "licitacion" });
      assert.deepEqual(soloLicitaciones.items.map((i) => i.codigo), ["1234-56-LE26"]);
      assert.equal(soloLicitaciones.total, 1);

      const soloAgiles = await lista(perfil, { tipo: "compra-agil" });
      assert.deepEqual(soloAgiles.items.map((i) => i.codigo).sort(), ["5001-1-COT26", "5002-1-COT26"]);
      assert.equal(soloAgiles.total, 2);
      assert.ok(soloAgiles.items.every((i) => i.tipo === "compra-agil"));

      // La faceta cuenta lo que hay en la lista, y sin filtro suma las dos.
      const todas = await lista(perfil);
      assert.equal(todas.facetas.tipo.find((f) => f.valor === "licitacion")?.cantidad, 1);
      assert.equal(todas.facetas.tipo.find((f) => f.valor === "compra-agil")?.cantidad, 2);
      assert.equal(
        todas.coinciden,
        soloLicitaciones.coinciden + soloAgiles.coinciden,
        "filtrar por cada familia tiene que dar lo mismo que no filtrar",
      );
    });

    test("O'Higgins de las dos API es una sola región, en el calce y en las facetas", async () => {
      // El perfil se escribe con apóstrofo (como lo entrega la API v1) y la
      // compra ágil está guardada con acento agudo (como la entrega la v2).
      const perfil = perfilDe({ palabras: ["aseo"], region: OHIGGINS_V1 });
      const r = await lista(perfil, { tipo: "compra-agil" });
      const agil = r.items.find((i) => i.codigo === "5001-1-COT26")!;
      assert.equal(agil.calce, 65, "45 de producto + 20 de territorio: sin normalizar serían 45");
      const territorio = agil.partes.find((p) => p.parte === "territorio")!;
      assert.equal(territorio.puntos, 20);
      assert.match(territorio.porque, /Es en tu región/);

      // Y se muestra con un solo nombre, el de la v1, no con los dos.
      assert.equal(agil.region, OHIGGINS_V1);
      const regiones = r.facetas.regiones.filter((f) => /Higgins/.test(f.valor));
      assert.equal(regiones.length, 1, "una sola entrada, no dos con la mitad de la cuenta cada una");

      // El selector del formulario también junta las dos escrituras.
      const { regiones: opciones } = await opcionesDePerfil(sql);
      const deOhiggins = opciones.filter((o) => /Higgins/.test(o.valor));
      assert.equal(deOhiggins.length, 1);
      assert.equal(deOhiggins[0].valor, OHIGGINS_V1);
      assert.equal(deOhiggins[0].cantidad, 2, "las dos compras ágiles de O'Higgins, la abierta y la cerrada");
    });

    test("el monto de una compra ágil se compara igual, pero se dice que es un tope", async () => {
      const perfil = perfilDe({ palabras: ["aseo"], montoMin: 1000000 });
      const r = await lista(perfil, { tipo: "compra-agil" });

      const alcanza = r.items.find((i) => i.codigo === "5001-1-COT26")!;
      const monto = alcanza.partes.find((p) => p.parte === "monto")!;
      assert.equal(monto.puntos, 15, "5 millones pasan el mínimo de 1 millón");
      assert.match(monto.porque, /tope disponible, no un estimado/, "la pantalla no puede llamarlo estimado");
      assert.match(monto.porque, /suele ser menos/);

      // La de 800 mil no alcanza, y el porqué tampoco promete nada.
      const noAlcanza = r.items.find((i) => i.codigo === "5002-1-COT26")!;
      const bajo = noAlcanza.partes.find((p) => p.parte === "monto")!;
      assert.ok(bajo.puntos < 15);
      assert.match(bajo.porque, /ni así alcanza/);

      // Una licitación sigue diciendo lo suyo, sin hablar de topes.
      const deLicitacion = (await lista(perfil, { tipo: "licitacion" })).items[0].partes.find((p) => p.parte === "monto")!;
      assert.match(deLicitacion.porque, /pasa tu mínimo/);
      assert.doesNotMatch(deLicitacion.porque, /tope/);
    });

    test("el rubro de una compra ágil sale de sus productos solicitados", async () => {
      // El mismo rubro 76 que la licitación de aseo: el UNSPSC es el puente
      // entre las dos familias.
      const porRubro = await lista(perfilDe({ rubros: ["76"] }));
      assert.deepEqual(porRubro.items.map((i) => i.codigo).sort(), ["1234-56-LE26", "5001-1-COT26"]);
      assert.equal(porRubro.items.find((i) => i.codigo === "5001-1-COT26")!.calce, 20, "20 de rubro, sin palabras");
      assert.deepEqual(porRubro.items.find((i) => i.codigo === "5001-1-COT26")!.rubros, ["76"]);
      // La que no tiene productos cargados no entra por rubro, porque no se sabe.
      assert.ok(!porRubro.items.some((i) => i.codigo === "5002-1-COT26"));
    });

    test("la compra ágil sin detalle lo dice, en vez de parecer que no calza", async () => {
      const r = await lista(perfilDe({ palabras: ["aseo"], rubros: ["76"] }));
      const sinDetalle = r.items.find((i) => i.codigo === "5002-1-COT26")!;
      assert.equal(sinDetalle.detallePendiente, true);
      assert.deepEqual(sinDetalle.rubros, [], "del listado no vienen los productos");
      const rubro = sinDetalle.partes.find((p) => p.parte === "rubro")!;
      assert.equal(rubro.puntos, 10, "media parte mientras el dato nos falte a nosotros");
      assert.match(rubro.porque, /todavía no tiene sus productos cargados/);

      const conDetalle = r.items.find((i) => i.codigo === "5001-1-COT26")!;
      assert.equal(conDetalle.detallePendiente, false);
    });

    test("los órdenes funcionan con las dos familias juntas", async () => {
      const perfil = perfilDe({ palabras: ["aseo"] });

      // Por monto se mira lo que publique cada familia: el estimado de una
      // licitación o el tope de una compra ágil.
      const porMonto = await lista(perfil, { orden: "monto" });
      assert.deepEqual(porMonto.items.map((i) => i.codigo), ["1234-56-LE26", "5001-1-COT26", "5002-1-COT26"]);

      // Por cierre, la compra ágil que cierra en 3 días va antes que la
      // licitación que cierra en 7.
      const porCierre = await lista(perfil, { orden: "cierre" });
      assert.deepEqual(porCierre.items.map((i) => i.codigo), ["5001-1-COT26", "1234-56-LE26", "5002-1-COT26"]);

      // Por competencia, primero la que tiene menos gente compitiendo. Las dos
      // familias lo miden distinto y la fila lo dice: la licitación lleva 6
      // oferentes esperados (de la historia que cargó la prueba de más arriba) y
      // la compra ágil 3 cotizaciones que ya recibió.
      const porCompetencia = await lista(perfil, { orden: "competencia" });
      assert.equal(
        porCompetencia.items.find((i) => i.codigo === "1234-56-LE26")!.oferentesEsperados,
        6,
        "si esto cambia, el orden de abajo deja de probar lo que dice probar",
      );
      assert.deepEqual(porCompetencia.items.map((i) => i.codigo), ["5001-1-COT26", "1234-56-LE26", "5002-1-COT26"]);

      // Y el filtro de cierre cuenta igual en las dos tablas: lo que promete la
      // faceta es lo que entrega el filtro.
      for (const cierre of CIERRES) {
        const prometido = (await lista(perfil)).facetas.cierre.find((f) => f.valor === cierre)?.cantidad;
        const entregado = (await lista(perfil, { cierre })).coinciden;
        assert.equal(entregado, prometido, `la faceta "${cierre}" promete ${prometido} y el filtro da ${entregado}`);
      }
    });

    test("una palabra de exclusión saca también a la compra ágil", async () => {
      const r = await lista(perfilDe({ palabras: ["aseo"], excluir: ["consultorio"] }));
      assert.ok(!r.items.some((i) => i.codigo === "5002-1-COT26"), "la excluida no aparece");
      assert.equal(r.excluidas, 1);
      assert.ok(r.items.some((i) => i.codigo === "5001-1-COT26"), "la otra compra ágil sigue");
    });
  });

  describe("la ficha cuando Mercado Público no responde", () => {
    // Nadie escucha en el puerto 9, así que la consulta falla de inmediato:
    // es la caída de la API, sin esperar un timeout de red.
    const API_CAIDA = "http://127.0.0.1:9/caida";
    const guardados = { base: process.env.MP_API_BASE, ticket: process.env.MP_API_TICKET };

    before(async () => {
      await sql`delete from licitaciones where codigo like '7%'`;
      // Una que la ingesta vio en el listado pero cuyo detalle no alcanzó a
      // traer: es el caso común, porque el detalle se pide con presupuesto.
      await sql`
        insert into licitaciones (codigo, nombre, codigo_estado, estado, organismo_nombre, region,
                                  monto_estimado, moneda, fecha_cierre, visto_en_listado)
        values ('7001-1-LE26', 'Suministro de agua potable rural', 5, 'Publicada',
                'Municipalidad de Curepto', 'Región del Maule', 5500000, 'CLP',
                now() + interval '2 days', now())`;
      await sql`
        insert into items (codigo_licitacion, correlativo, codigo_producto, nombre_producto, cantidad, unidad)
        values ('7001-1-LE26', 1, '44121500', 'Resmas de papel', 10, 'Caja')`;
      // Otra con el detalle completo guardado.
      await sql`
        insert into licitaciones (codigo, nombre, codigo_estado, estado, detalle, visto_en_listado)
        values ('7002-1-LE26', 'Con detalle guardado', 5, 'Publicada',
                ${sql.json({ CodigoExterno: "7002-1-LE26", Nombre: "Con detalle guardado", MontoEstimado: 999 })}, now())`;
    });

    after(() => {
      process.env.MP_API_BASE = guardados.base;
      process.env.MP_API_TICKET = guardados.ticket;
    });

    test("con el detalle guardado ni se consulta la API", async () => {
      process.env.MP_API_BASE = API_CAIDA;
      process.env.MP_API_TICKET = "ticket-de-prueba";
      const ficha = await obtenerFicha("7002-1-LE26");
      assert.equal(ficha?.fuente, "base");
      assert.equal(ficha?.detalle.MontoEstimado, 999);
    });

    test("sin detalle y con la API caída, la ficha sale de la base en vez de romperse", async () => {
      process.env.MP_API_BASE = API_CAIDA;
      process.env.MP_API_TICKET = "ticket-de-prueba";
      const ficha = await obtenerFicha("7001-1-LE26");
      // Antes esto lanzaba y el visitante veía "Algo falló al cargar la página",
      // teniendo guardados el organismo, el monto y el cierre.
      assert.equal(ficha?.fuente, "base-parcial");
      assert.equal(ficha?.detalle.Nombre, "Suministro de agua potable rural");
      assert.equal(ficha?.detalle.Comprador?.NombreOrganismo, "Municipalidad de Curepto");
      assert.equal(ficha?.detalle.MontoEstimado, 5500000);
      assert.ok(ficha?.detalle.Fechas?.FechaCierre, "el cierre es lo que más se necesita");
      assert.equal(ficha?.detalle.Items?.Listado?.[0].NombreProducto, "Resmas de papel");
    });

    test("sin ticket pasa lo mismo: la base manda", async () => {
      delete process.env.MP_API_TICKET;
      const ficha = await obtenerFicha("7001-1-LE26");
      assert.equal(ficha?.fuente, "base-parcial");
    });

    test("una licitación que no está en ninguna parte sigue siendo 404, no un error", async () => {
      delete process.env.MP_API_TICKET;
      assert.equal(await obtenerFicha("7999-9-LE26"), null);
    });

    test("si la API falla y no hay nada guardado, el error se propaga: no hay qué mostrar", async () => {
      process.env.MP_API_BASE = API_CAIDA;
      process.env.MP_API_TICKET = "ticket-de-prueba";
      await assert.rejects(() => obtenerFicha("7998-9-LE26"), /No se pudo consultar Mercado Público/);
    });

    test("un código con formato inválido no llega ni a la base", async () => {
      assert.equal(await obtenerFicha("no-es-un-codigo"), null);
    });
  });

  describe("reprocesar un mes ya cargado", () => {
    // Cuando cambia el código que agrega, los datos guardados quedan mal pero
    // el archivo no cambió, así que su ETag tampoco: sin forzar, la carga se
    // saltaría justo los meses que hay que rehacer. Así estuvieron nueve meses
    // de win rate en cero.
    const ENC = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const FILAS = [["9-9-LE26", "ORG9", "44121500", "9-9", "100", "Seleccionada", "100", "1000"]];

    function entorno() {
      const vistos: string[] = [];
      const descargar = async () => ({ etag: '"igual"', modificado: null, bytes: (async function* () {})() });
      const abrir = async () => {
        async function* gen() {
          yield* FILAS;
        }
        return { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() };
      };
      return { vistos, descargar, abrir };
    }

    const mes = { anio: 2025, mes: 3 };

    test("sin forzar, un mes con el mismo ETag se salta", async () => {
      await sql`delete from archivos_procesados where fuente = 'licitaciones' and anio = 2025`;
      const { descargar, abrir } = entorno();
      const comun = {
        sql,
        hoy: mes,
        desde: mes,
        limiteMs: 60_000,
        descargar: descargar as never,
        abrir: abrir as never,
      };
      const procesador = async (tabla: never, anio: number, m: number, etag: string | null) => {
        const x = await procesarMes(sql, tabla, anio, m, etag);
        return { filas: x.filas, registros: x.licitaciones };
      };
      const primera = await cargarHistorico({ ...comun, procesadores: { licitaciones: procesador as never } });
      assert.equal(primera.procesados.length, 1, "la primera vez sí se procesa");

      const segunda = await cargarHistorico({ ...comun, procesadores: { licitaciones: procesador as never } });
      assert.equal(segunda.procesados.length, 0);
      assert.equal(segunda.saltados.length, 1, "el mismo ETag se salta");
    });

    test("con forzar, el mismo mes se vuelve a procesar", async () => {
      const { descargar, abrir } = entorno();
      const procesador = async (tabla: never, anio: number, m: number, etag: string | null) => {
        const x = await procesarMes(sql, tabla, anio, m, etag);
        return { filas: x.filas, registros: x.licitaciones };
      };
      const r = await cargarHistorico({
        sql,
        hoy: mes,
        desde: mes,
        limiteMs: 60_000,
        forzar: true,
        descargar: descargar as never,
        abrir: abrir as never,
        procesadores: { licitaciones: procesador as never },
      });
      assert.equal(r.procesados.length, 1);
      assert.equal(r.saltados.length, 0);
      // Y el dato quedó bien: la oferta marcada "Seleccionada" cuenta como ganada.
      const w = await winRateDeProveedor(sql, "9-9");
      assert.equal(w.ganadas, 1);
      assert.equal(w.ofertadas, 1);
      assert.equal(w.tasa, 1);
    });
  });

  describe("la historia de un proveedor", () => {
    // Un mes de mentira, pero con la forma del de verdad: el RUT viene CON
    // puntos, como lo escribe la fuente, y las consultas lo buscan sin ellos.
    const ENC = [
      "CodigoExterno",
      "CodigoOrganismo",
      "CodigoProductoONU",
      "RutProveedor",
      "MontoUnitarioOferta",
      "Oferta seleccionada",
      "MontoLineaAdjudica",
      "MontoEstimado",
      "NombreProveedor",
    ];
    const S = "Seleccionada";
    const N = "No Seleccionada";
    const FILAS = [
      // Pierde ofertando MÁS BARATO que quien gana: el caso que importa.
      ["A-1-LE26", "ORG1", "44121500", "78.307.503-2", "5000000", N, "", "9000000", "Mi Empresa"],
      ["A-1-LE26", "ORG1", "44121500", "76.830.090-9", "5998000", S, "5998000", "9000000", "Rival Grande"],
      ["A-1-LE26", "ORG1", "44121500", "11.111.111-1", "7000000", N, "", "9000000", "Otro"],
      // Pierde empatando el precio exacto.
      ["B-2-LE26", "ORG2", "44121501", "78.307.503-2", "5500000", N, "", "9000000", "Mi Empresa"],
      ["B-2-LE26", "ORG2", "44121501", "76.830.090-9", "5500000", S, "5500000", "9000000", "Rival Grande"],
      // Pierde siendo más caro.
      ["C-3-LE26", "ORG1", "44121500", "78.307.503-2", "9000000", N, "", "9000000", "Mi Empresa"],
      ["C-3-LE26", "ORG1", "44121500", "22.222.222-2", "4000000", S, "4000000", "9000000", "Barato SpA"],
      // Gana una.
      ["D-4-LE26", "ORG1", "44121500", "78.307.503-2", "1000000", S, "1000000", "9000000", "Mi Empresa"],
      // Dos líneas en la misma licitación: una sola oferta, montos sumados, y
      // NO es comparable con quien ofertó a una sola línea.
      ["E-5-LE26", "ORG3", "44121500", "78.307.503-2", "1000", N, "", "9000000", "Mi Empresa"],
      ["E-5-LE26", "ORG3", "44121502", "78.307.503-2", "2000", N, "", "9000000", "Mi Empresa"],
      ["E-5-LE26", "ORG3", "44121500", "76.830.090-9", "2500", S, "2500", "9000000", "Rival Grande"],
    ];

    before(async () => {
      async function* gen() {
        yield* FILAS;
      }
      await procesarMes(sql, { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() }, 2025, 6, '"ofertas"');
    });

    test("el RUT se guarda sin puntos, así que se encuentra escribiéndolo de cualquier forma", async () => {
      // Este es el error que tenía /api/lista: buscaba "78307503-2" y la base
      // guardaba "78.307.503-2", así que el historial volvía vacío siempre.
      const conPuntos = await resumenDeProveedor(sql, "78.307.503-2");
      const sinPuntos = await resumenDeProveedor(sql, "78307503-2");
      assert.equal(conPuntos.ofertadas, 5);
      assert.deepEqual(conPuntos, sinPuntos);
      assert.equal(conPuntos.rut, "78307503-2");
      assert.equal(conPuntos.nombre, "Mi Empresa");
    });

    test("resumen: 5 ofertas, 1 ganada, y el desglose de por qué perdió las otras", async () => {
      const r = await resumenDeProveedor(sql, "78.307.503-2");
      assert.equal(r.ofertadas, 5);
      assert.equal(r.ganadas, 1);
      assert.equal(r.tasa, 0.2);
      assert.equal(r.adjudicado, 1000000);
      // De las 4 perdidas, solo 3 son comparables: en E-5 ofertó a dos líneas y
      // el ganador a una, así que los montos no se pueden comparar.
      assert.equal(r.comparables, 3);
      assert.equal(r.masBaratoYPerdio, 1); // A-1
      assert.equal(r.mismoPrecioYPerdio, 1); // B-2
      assert.equal(r.masCaro, 1); // C-3
    });

    test("historial: cada licitación con quién ganó, a cuánto y cuántos competían", async () => {
      const h = await historialDeProveedor(sql, "78.307.503-2");
      assert.equal(h.length, 5);
      const a = h.find((x) => x.codigo === "A-1-LE26")!;
      assert.equal(a.oferentes, 3);
      assert.equal(a.monto, 5000000);
      assert.equal(a.gano, false);
      assert.equal(a.ganadorRut, "76830090-9");
      assert.equal(a.ganadorNombre, "Rival Grande");
      assert.equal(a.ganadorMonto, 5998000);
      // La que ganó no tiene otro adjudicado que mostrar.
      const d = h.find((x) => x.codigo === "D-4-LE26")!;
      assert.equal(d.gano, true);
      assert.equal(d.adjudicado, 1000000);
      assert.equal(d.ganadorRut, null);
      // La de dos líneas suma los montos y dice cuántas eran.
      const e = h.find((x) => x.codigo === "E-5-LE26")!;
      assert.equal(e.monto, 3000);
      assert.equal(e.lineas, 2);
      assert.equal(e.ganadorLineas, 1);
    });

    test("competidores: quién le gana más seguido, y cuántas de esas ofertando él más barato", async () => {
      const c = await competidoresDeProveedor(sql, "78.307.503-2");
      assert.equal(c[0].rut, "76830090-9");
      assert.equal(c[0].nombre, "Rival Grande");
      assert.equal(c[0].veces, 3); // A-1, B-2 y E-5
      // Solo A-1 cuenta: en B-2 empató y en E-5 las líneas no son comparables.
      assert.equal(c[0].vecesSiendoMasCaro, 1);
      const barato = c.find((x) => x.rut === "22222222-2")!;
      assert.equal(barato.veces, 1);
      assert.equal(barato.vecesSiendoMasCaro, 0);
    });

    test("organismos: dónde compite y dónde gana", async () => {
      const o = await organismosDeProveedor(sql, "78.307.503-2");
      const org1 = o.find((x) => x.organismo === "ORG1")!;
      assert.equal(org1.ofertadas, 3); // A-1, C-3, D-4
      assert.equal(org1.ganadas, 1);
    });

    test("un RUT que nunca ofertó devuelve ceros, no se cae ni inventa", async () => {
      const r = await resumenDeProveedor(sql, "99.999.999-9");
      assert.equal(r.ofertadas, 0);
      assert.equal(r.ganadas, 0);
      assert.equal(r.tasa, null);
      assert.equal(r.nombre, null);
      assert.deepEqual(await historialDeProveedor(sql, "99.999.999-9"), []);
      assert.deepEqual(await competidoresDeProveedor(sql, "99.999.999-9"), []);
    });

    test("reprocesar el mes no duplica las ofertas", async () => {
      async function* gen() {
        yield* FILAS;
      }
      await procesarMes(sql, { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() }, 2025, 6, '"ofertas"');
      const r = await resumenDeProveedor(sql, "78.307.503-2");
      assert.equal(r.ofertadas, 5);
    });

    test("la misma licitación en dos meses es UNA oferta, no dos", async () => {
      // Una licitación aparece en el CSV de varios meses: se publica en uno y
      // se adjudica en otro. Contarla por mes diría que ofertó el doble.
      const mes = async (m: number, sel: string, adj: string) => {
        async function* gen() {
          yield ["F-6-LE26", "ORG4", "44121500", "78.307.503-2", "4000", sel, adj, "9000", "Mi Empresa"];
          yield ["F-6-LE26", "ORG4", "44121500", "11.111.111-1", "4500", sel === S ? N : S, sel === S ? "" : "4500", "9000", "Otro"];
        }
        await procesarMes(sql, { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() }, 2025, m, `"m${m}"`);
      };
      // Julio: abierta, nadie adjudicado todavía. Agosto: se la ganó él.
      await mes(7, N, "");
      await mes(8, S, "4000");
      const r = await resumenDeProveedor(sql, "78.307.503-2");
      assert.equal(r.ofertadas, 6); // las 5 de junio + esta, no 7
      const h = await historialDeProveedor(sql, "78.307.503-2");
      const f = h.filter((x) => x.codigo === "F-6-LE26");
      assert.equal(f.length, 1);
      assert.equal(f[0].gano, true); // queda el estado de agosto
      assert.equal(f[0].adjudicado, 4000);
    });

    test("un archivo más viejo NO pisa el resultado ya adjudicado", async () => {
      // La carga histórica retrocede del mes actual hacia atrás, así que sin
      // cuidado un CSV viejo devolvería la licitación a "abierta, sin ganador".
      async function* gen() {
        yield ["F-6-LE26", "ORG4", "44121500", "78.307.503-2", "4000", N, "", "9000", "Mi Empresa"];
      }
      await procesarMes(sql, { columnas: ENC, indice: indiceColumnas(ENC), filas: gen() }, 2025, 5, '"m5"');
      const h = await historialDeProveedor(sql, "78.307.503-2");
      const f = h.find((x) => x.codigo === "F-6-LE26")!;
      assert.equal(f.gano, true, "el mes 5 no debe pisar lo que dijo el mes 8");
      assert.equal(f.anio, 2025);
      assert.equal(f.mes, 8);
    });

    test("el presupuesto es de la licitación, igual para todos sus oferentes", async () => {
      const filas = await sql`
        select rut, presupuesto from ofertas where codigo_licitacion = 'A-1-LE26' order by rut`;
      assert.equal(filas.length, 3);
      for (const f of filas) assert.equal(Number(f.presupuesto), 9000000);
    });

    test("se puede medir cuánto del presupuesto adjudica el organismo", async () => {
      // Esta es la pregunta que `agregados_licitaciones` NO puede responder:
      // allá la fila es por producto y la razón da una mediana de 0,078 porque
      // compara el presupuesto de la licitación entera contra lo adjudicado de
      // un solo producto. Acá ambos lados hablan de la misma licitación.
      const filas = await sql`
        select codigo_licitacion,
               sum(adjudicado) as adjudicado,
               max(presupuesto) as presupuesto
        from ofertas
        where codigo_licitacion in ('A-1-LE26', 'D-4-LE26')
        group by codigo_licitacion
        order by codigo_licitacion`;
      const a = filas.find((f) => f.codigo_licitacion === "A-1-LE26")!;
      assert.equal(Number(a.adjudicado), 5998000);
      assert.equal(Number(a.presupuesto), 9000000);
      // D-4 se adjudicó por muy debajo del presupuesto; A-1 por dos tercios.
      const d = filas.find((f) => f.codigo_licitacion === "D-4-LE26")!;
      assert.equal(Number(d.adjudicado) / Number(d.presupuesto), 1000000 / 9000000);
    });
  });

  describe("las Compras Ágiles que ganó", () => {
    // Una Compra Ágil ganada NO está en `ofertas`: esa tabla sale del CSV de
    // licitaciones. Antes de esto, un proveedor que había ganado una veía "0
    // ganadas" en su ficha, que es falso aunque cada número por separado fuera
    // cierto. Caso real que lo destapó: GEOPOLIS en Papudo, mayo de 2026.
    const ENC_OC = [
      "Codigo",
      "CodigoOrganismoPublico",
      "codigoProductoONU",
      "RutSucursal",
      "precioNeto",
      "totalLineaNeto",
      "EsCompraAgil",
      "FechaEnvio",
      "FechaAceptacion",
      "Nombre",
      "MontoTotalOC_PesosChilenos",
      "TipoMonedaOC",
      "Estado",
    ];
    const FILAS_OC = [
      // La ganada, con su cotización dentro del nombre.
      ["7-1-AG26", "ORG-AGIL", "80111715", "78.307.503-2", "5000000", "5000000", "Si",
       "2026-05-26T10:00:00", "2026-06-11T10:00:00", "Servicio compra ágil: 7-9-COT26", "5000000", "CLP", "Aceptada"],
      // Otra del mismo proveedor, cancelada: cuenta como ganada pero no suma plata.
      ["7-2-AG26", "ORG-AGIL", "80111715", "78.307.503-2", "900000", "900000", "Si",
       "2026-05-20T10:00:00", "2026-05-22T10:00:00", "Otra compra", "900000", "CLP", "Cancelada"],
      // De otro proveedor: no debe aparecer en el historial del primero.
      ["7-3-AG26", "ORG-AGIL", "80111715", "44.444.444-4", "100000", "100000", "Si",
       "2026-05-21T10:00:00", "2026-05-23T10:00:00", "De otro", "100000", "CLP", "Aceptada"],
      // Orden de licitación: no entra, ya está cubierta por `ofertas`.
      ["7-4-OC26", "ORG-AGIL", "80111715", "78.307.503-2", "7000000", "7000000", "No",
       "2026-05-21T10:00:00", "2026-05-23T10:00:00", "De licitación", "7000000", "CLP", "Aceptada"],
    ];

    before(async () => {
      async function* gen() {
        yield* FILAS_OC;
      }
      await procesarMesOrdenes(sql, { columnas: ENC_OC, indice: indiceColumnas(ENC_OC), filas: gen() }, 2026, 5, '"ganadas"');
    });

    test("guarda una fila por orden ágil, con el RUT de RutSucursal", async () => {
      const g = await comprasAgilesGanadas(sql, "78.307.503-2");
      assert.deepEqual(g.map((x) => x.codigoOrden).sort(), ["7-1-AG26", "7-2-AG26"]);
      const papudo = g.find((x) => x.codigoOrden === "7-1-AG26")!;
      assert.equal(papudo.monto, 5000000);
      assert.equal(typeof papudo.monto, "number", "`numeric` vuelve como string de Postgres");
      assert.equal(papudo.cotizacion, "7-9-COT26");
      assert.equal(papudo.estado, "Aceptada");
      assert.equal(papudo.producto, "80111715");
    });

    test("una orden de licitación no entra: ya está en ofertas", async () => {
      const g = await comprasAgilesGanadas(sql, "78.307.503-2");
      assert.equal(g.some((x) => x.codigoOrden === "7-4-OC26"), false);
    });

    test("la cancelada cuenta como ganada pero no suma al monto vendido", async () => {
      // El proveedor sí la ganó y después se cayó: esconderla sería mentir, y
      // sumarla también.
      const r = await resumenCompraAgil(sql, "78.307.503-2");
      assert.equal(r.ganadas, 2);
      assert.equal(r.monto, 5000000);
    });

    test("cada proveedor ve solo lo suyo", async () => {
      const otro = await resumenCompraAgil(sql, "44.444.444-4");
      assert.equal(otro.ganadas, 1);
      assert.equal(otro.monto, 100000);
      const ninguna = await resumenCompraAgil(sql, "55.555.555-5");
      assert.deepEqual(ninguna, { ganadas: 0, monto: 0 });
      assert.deepEqual(await comprasAgilesGanadas(sql, "55.555.555-5"), []);
    });

    test("reprocesar el mes no duplica las órdenes", async () => {
      async function* gen() {
        yield* FILAS_OC;
      }
      await procesarMesOrdenes(sql, { columnas: ENC_OC, indice: indiceColumnas(ENC_OC), filas: gen() }, 2026, 5, '"ganadas2"');
      const r = await resumenCompraAgil(sql, "78.307.503-2");
      assert.equal(r.ganadas, 2, "la clave primaria es la orden, no (orden, mes)");
    });
  });

  describe("el nombre de cada organismo", () => {
    // Los organismos del histórico NO están en `licitaciones`: esa tabla solo
    // guarda lo que se consultó por la API. Medido en producción: 1.083
    // organismos en `ofertas` y seis en `licitaciones`.
    const ENC3 = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado", "NombreOrganismo"];
    const FILAS3 = [
      ["N-1-LE26", "ORG-NOM-1", "44121500", "44.444.444-4", "100", "Seleccionada", "100", "1000", "Municipalidad de Pirque"],
      ["N-2-LE26", "ORG-NOM-2", "44121500", "44.444.444-4", "200", "No Seleccionada", "", "1000", "Hospital de Talca"],
    ];

    before(async () => {
      async function* gen() {
        yield* FILAS3;
      }
      await procesarMes(sql, { columnas: ENC3, indice: indiceColumnas(ENC3), filas: gen() }, 2025, 7, '"organismos"');
    });

    test("procesarMes llena la tabla organismos desde el CSV", async () => {
      const filas = await sql`select codigo, nombre from organismos where codigo like 'ORG-NOM-%' order by codigo`;
      assert.deepEqual(
        filas.map((f) => ({ codigo: f.codigo, nombre: f.nombre })),
        [
          { codigo: "ORG-NOM-1", nombre: "Municipalidad de Pirque" },
          { codigo: "ORG-NOM-2", nombre: "Hospital de Talca" },
        ],
      );
    });

    test("nombresDeOrganismos resuelve varios códigos en una consulta", async () => {
      const m = await nombresDeOrganismos(sql, ["ORG-NOM-1", "ORG-NOM-2"]);
      assert.equal(m.get("ORG-NOM-1"), "Municipalidad de Pirque");
      assert.equal(m.get("ORG-NOM-2"), "Hospital de Talca");
    });

    test("un código sin nombre no aparece en el mapa, y no es un error", async () => {
      // La interfaz muestra el código pelado en ese caso, no se cae.
      const m = await nombresDeOrganismos(sql, ["ORG-NOM-1", "ORG-QUE-NO-EXISTE"]);
      assert.equal(m.size, 1);
      assert.equal(m.has("ORG-QUE-NO-EXISTE"), false);
    });

    test("sin códigos no consulta nada y devuelve un mapa vacío", async () => {
      // Un `in` con lista vacía es un error de sintaxis en Postgres, no una
      // lista vacía: sin la guarda, esta llamada tiraría una excepción.
      assert.equal((await nombresDeOrganismos(sql, [])).size, 0);
      assert.equal((await nombresDeOrganismos(sql, ["", ""])).size, 0);
    });
  });

  describe("cómo se gana una compra", () => {
    // Un organismo con seis licitaciones, que es el mínimo para publicar una
    // estadística. HOY está fijo para que el filtro de meses cerrados no
    // dependa de cuándo se corran las pruebas.
    const HOY = new Date("2026-01-15T00:00:00Z");
    const ENC2 = ["CodigoExterno", "CodigoOrganismo", "CodigoProductoONU", "RutProveedor", "MontoUnitarioOferta", "Oferta seleccionada", "MontoLineaAdjudica", "MontoEstimado"];
    const S2 = "Seleccionada";
    const N2 = "No Seleccionada";
    const P = "55101500";
    const FILAS2 = [
      // Gana la más barata, y se adjudica el 50 % del presupuesto.
      ["G-1-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "400", S2, "500", "1000"],
      ["G-1-LE26", "ORG-COMPETENCIA", P, "22.222.222-2", "600", N2, "", "1000"],
      // Gana la más CARA: el organismo no decide solo por precio.
      ["G-2-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "900", S2, "900", "1000"],
      ["G-2-LE26", "ORG-COMPETENCIA", P, "22.222.222-2", "500", N2, "", "1000"],
      // Gana la más barata.
      ["G-3-LE26", "ORG-COMPETENCIA", P, "22.222.222-2", "300", S2, "400", "1000"],
      ["G-3-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "800", N2, "", "1000"],
      // Un solo oferente: no entra en "¿gana la más barata?".
      ["G-4-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "700", S2, "700", "1000"],
      // Desierta: nadie seleccionado.
      ["G-5-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "600", N2, "", "1000"],
      ["G-5-LE26", "ORG-COMPETENCIA", P, "22.222.222-2", "650", N2, "", "1000"],
      // Sexta, para llegar al mínimo.
      ["G-6-LE26", "ORG-COMPETENCIA", P, "11.111.111-1", "500", S2, "600", "1000"],
      ["G-6-LE26", "ORG-COMPETENCIA", P, "22.222.222-2", "550", N2, "", "1000"],
    ];

    before(async () => {
      async function* gen() {
        yield* FILAS2;
      }
      await procesarMes(sql, { columnas: ENC2, indice: indiceColumnas(ENC2), filas: gen() }, 2025, 9, '"competencia"');
    });

    test("el rango de adjudicación sale de adjudicado/presupuesto, no del monto ofertado", async () => {
      // Razones adjudicadas: 0,5 · 0,9 · 0,4 · 0,7 · 0,6 (la desierta no entra).
      // Aplicadas a un presupuesto de 2.000 dan el rango en pesos.
      const r = await rangoDeAdjudicacion(sql, "55101500", 2000, HOY);
      assert.ok(r, "con 5 licitaciones adjudicadas debe haber rango");
      assert.equal(r.n, 5);
      assert.equal(r.mediana, 0.6);
      assert.equal(r.tipico, 1200); // 2000 × 0,6
      assert.equal(r.p25, 0.5);
      assert.equal(r.desde, 1000);
      assert.equal(r.p75, 0.7);
      assert.equal(r.hasta, 1400);
      // 0,7 / 0,5 no llega al doble, así que el rango sirve para orientar un
      // precio. Cuando sí lo pasa, la pantalla avisa en vez de callarlo: medido
      // en una licitación real, 20 licitaciones del mismo producto dieron un
      // rango de 22 % a 80 % del presupuesto.
      assert.equal(r.disperso, false);
    });

    test("sin presupuesto de la compra, el rango da la razón pero no los pesos", async () => {
      const r = await rangoDeAdjudicacion(sql, "55101500", null, HOY);
      assert.ok(r);
      assert.equal(r.mediana, 0.6);
      assert.equal(r.desde, null);
      assert.equal(r.tipico, null);
      assert.equal(r.hasta, null);
    });

    test("un producto con pocas licitaciones no publica rango: es anécdota, no tendencia", async () => {
      assert.equal(await rangoDeAdjudicacion(sql, "99999999", 1000, HOY), null);
    });

    test("cómo compra el organismo: gana la más barata 2 de 3 veces", async () => {
      const c = await comoCompra(sql, "ORG-COMPETENCIA", HOY);
      assert.ok(c);
      assert.equal(c.licitaciones, 6);
      // Con dos o más ofertas comparables: G-1, G-2, G-3 y G-6. G-4 tiene un
      // solo oferente y G-5 no tiene ganador, así que ninguna de las dos
      // cuenta. De esas cuatro, la más barata gana en G-1 (400 contra 600),
      // G-3 (300 contra 800) y G-6 (500 contra 550); en G-2 gana la más cara.
      assert.equal(c.conCompetencia, 4);
      assert.equal(c.ganaElMasBarato, 3 / 4);
      // G-5 quedó sin nada adjudicado: 1 de 6.
      assert.equal(c.sinAdjudicar, 1 / 6);
      assert.equal(c.pagaElPresupuesto, 0.6);
    });

    test("los meses recientes NO entran: 'sin adjudicar' sería casi todo", async () => {
      // Medido en producción: 21,4 % en un mes cerrado contra 75,4 % en el mes
      // en curso. Con HOY en 2025-10, el mes 2025-9 todavía no está cerrado.
      const c = await comoCompra(sql, "ORG-COMPETENCIA", new Date("2025-10-01T00:00:00Z"));
      assert.equal(c, null, "un mes sin cerrar no debe producir estadística");
    });

    test("un organismo con pocas licitaciones no publica estadística", async () => {
      assert.equal(await comoCompra(sql, "ORG-QUE-NO-EXISTE", HOY), null);
    });

    test("el mercado entero da la referencia contra la que se compara el organismo", async () => {
      // Sin un "normal", decir "81 %" no informa: puede ser mucho o poco.
      const m = await ganaElMasBaratoEnElMercado(sql, HOY);
      assert.ok(m !== null, "con las licitaciones de prueba debe haber referencia");
      assert.ok(m >= 0 && m <= 1);
    });
  });
});
