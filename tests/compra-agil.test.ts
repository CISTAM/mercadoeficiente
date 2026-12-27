// Pruebas del cliente de Compra Ágil, sin base ni red: la forma de la
// respuesta, las fechas y el mapeo a filas.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detallar,
  ErrorCompraAgil,
  fechaCompraAgil,
  filaCompraAgil,
  listar,
  MAX_POR_PAGINA,
  MIN_POR_PAGINA,
  productosDeCompraAgil,
  TOPE_RESULTADOS,
  type ItemCA,
} from "../lib/compraAgil.ts";
import { compraAgilFalsa, itemCA } from "./datos-prueba.ts";

const ticket = "ticket-de-prueba";

test("fechaCompraAgil interpreta en UTC, con o sin la Z", () => {
  // La misma hora escrita de las dos formas tiene que dar el mismo instante:
  // la Z de esta API es decorativa y nadie convierte nada.
  const conZ = fechaCompraAgil("2026-12-29T13:00:00Z");
  const sinZona = fechaCompraAgil("2026-12-29 13:00");
  assert.equal(conZ?.toISOString(), "2026-12-29T13:00:00.000Z");
  assert.equal(sinZona?.toISOString(), "2026-12-29T13:00:00.000Z");
  // Milisegundos, como los de fecha_ultimo_cambio.
  assert.equal(fechaCompraAgil("2026-12-27T16:45:00.747Z")?.toISOString(), "2026-12-27T16:45:00.747Z");
  // Solo fecha.
  assert.equal(fechaCompraAgil("2026-12-29")?.toISOString(), "2026-12-29T00:00:00.000Z");
  for (const basura of [null, undefined, "", "   ", "ayer", 12345, {}]) {
    assert.equal(fechaCompraAgil(basura), null, `${JSON.stringify(basura)} no es una fecha`);
  }
  // El centinela de "sin fecha" no se cuela como año 1.
  assert.equal(fechaCompraAgil("0001-01-01T00:00:00Z"), null);
});

test("fechaCompraAgil NO corre las horas, que es el error que arruinaría el cierre", () => {
  // Si se tratara como hora de Chile (lo que hace la API v1), un cierre a las
  // 13:00 pasaría a ser 16:00 UTC. Esta prueba fija la diferencia entre las dos
  // API para que nadie "arregle" esto copiando fechaMercadoPublico.
  const d = fechaCompraAgil("2026-12-29 13:00");
  assert.equal(d?.getUTCHours(), 13);
});

test("filaCompraAgil saca la fila de la base del elemento del listado", () => {
  const fila = filaCompraAgil(itemCA("3190-225-COT26"));
  assert.equal(fila?.codigo, "3190-225-COT26");
  assert.equal(fila?.estado, "publicada");
  assert.equal(fila?.id_estado, 2);
  assert.equal(fila?.organismo_rut, "61.102.106-2");
  assert.equal(fila?.region_codigo, 6);
  assert.equal(fila?.region, "Región del Libertador General Bernardo O´Higgins");
  assert.equal(fila?.monto_disponible, 1882057);
  assert.equal(fila?.llamado, 1);
  assert.equal(fila?.fecha_cierre?.toISOString(), "2026-12-29T13:00:00.000Z");
});

test("filaCompraAgil aguanta lo que la API deja fuera", () => {
  // El listado trae menos campos que el detalle: lo que falta queda en null y
  // la fila se arma igual, en vez de reventar la ingesta entera.
  const fila = filaCompraAgil({ codigo: "1-1-COT26" });
  assert.equal(fila?.codigo, "1-1-COT26");
  assert.equal(fila?.nombre, "1-1-COT26", "sin nombre, se usa el código");
  assert.equal(fila?.region, null);
  assert.equal(fila?.monto_disponible, null);
  assert.equal(fila?.fecha_cierre, null);
  // Sin código no hay fila: no se puede guardar algo sin clave.
  assert.equal(filaCompraAgil({ nombre: "sin código" }), null);
  assert.equal(filaCompraAgil({ codigo: "   " }), null);
});

test("productosDeCompraAgil numera y limpia los productos pedidos", () => {
  const productos = productosDeCompraAgil({
    codigo: "1-1-COT26",
    productos_solicitados: [
      { codigo_producto: 80111618, nombre: " Servicios temporales ", cantidad: 5, unidad_medida: "EA" },
      { nombre: "sin código" },
    ],
  });
  assert.equal(productos.length, 2);
  assert.deepEqual(productos[0], {
    correlativo: 1,
    codigo_producto: "80111618",
    nombre_producto: "Servicios temporales",
    descripcion: null,
    cantidad: 5,
    unidad: "EA",
  });
  assert.equal(productos[1].correlativo, 2);
  assert.equal(productos[1].codigo_producto, null);
  assert.deepEqual(productosDeCompraAgil({ codigo: "1-1-COT26" }), []);
});

test("listar manda el ticket en la cabecera y nunca en la URL", async () => {
  const api = compraAgilFalsa({ total: 3 });
  await listar({ estado: "publicada" }, { ticket, fetch: api.fetch });
  const llamada = api.llamadas[0];
  assert.equal(llamada.url.searchParams.has("ticket"), false, "el ticket en la URL queda en los registros de nadie");
  assert.equal(llamada.ticket, ticket);
  assert.equal(llamada.url.searchParams.get("estado"), "publicada");
});

test("listar acota el tamaño de página a lo que la API acepta", async () => {
  const api = compraAgilFalsa({ total: 3 });
  // Pedir 3 es un 400 de verdad: gastar una consulta en un 400 es gastarla en
  // nada, así que se acota antes de salir.
  await listar({ porPagina: 3 }, { ticket, fetch: api.fetch });
  assert.equal(api.llamadas[0].url.searchParams.get("tamano_pagina"), String(MIN_POR_PAGINA));
  await listar({ porPagina: 500 }, { ticket, fetch: api.fetch });
  assert.equal(api.llamadas[1].url.searchParams.get("tamano_pagina"), String(MAX_POR_PAGINA));
});

test("listar avisa cuando el total viene topado", async () => {
  const api = compraAgilFalsa({ total: TOPE_RESULTADOS });
  const p = await listar({}, { ticket, fetch: api.fetch });
  assert.equal(p.truncado, true, "ese total significa que hay más y no se pueden recorrer");
  const corto = await compraAgilFalsa({ total: 12 }).fetch;
  const p2 = await listar({}, { ticket, fetch: corto });
  assert.equal(p2.truncado, false);
});

test("cambio_desde y ttl_cambio_ms son excluyentes: no se mandan juntos", async () => {
  const api = compraAgilFalsa({ total: 1 });
  await listar({ cambioDesde: "2026-12-27T00:00:00Z", ttlCambioMs: 3600000 }, { ticket, fetch: api.fetch });
  const q = api.llamadas[0].url.searchParams;
  assert.equal(q.get("cambio_desde"), "2026-12-27T00:00:00Z");
  assert.equal(q.has("ttl_cambio_ms"), false, "mandar los dos es un 400");
});

test("un error de la API llega con su mensaje y su código, sin el ticket", async () => {
  const api = compraAgilFalsa({ total: 1, fallarCon: () => ({ status: 429, mensaje: "Límite diario alcanzado" }) });
  await assert.rejects(
    () => listar({}, { ticket, fetch: api.fetch }),
    (e: unknown) => {
      assert.ok(e instanceof ErrorCompraAgil);
      assert.equal(e.status, 429);
      assert.match(e.message, /429/);
      assert.match(e.message, /Límite diario/);
      assert.equal(e.message.includes(ticket), false, "el mensaje nunca lleva el ticket");
      return true;
    },
  );
});

test("un ticket que la API rechaza da 401 y no se confunde con 'no hay nada'", async () => {
  const api = compraAgilFalsa({ total: 5 });
  await assert.rejects(
    () => listar({}, { ticket: "otro", fetch: api.fetch }),
    (e: unknown) => e instanceof ErrorCompraAgil && e.status === 401,
  );
});

test("detallar devuelve null cuando la API responde sin compra", async () => {
  const api = compraAgilFalsa({ total: 1, detalles: { "3190-225-COT26": itemCA("3190-225-COT26") } });
  const d = await detallar("3190-225-COT26", { ticket, fetch: api.fetch });
  assert.equal(d?.codigo, "3190-225-COT26");
  assert.equal(await detallar("no-existe", { ticket, fetch: api.fetch }), null);
});

test("una respuesta que no dice OK no se toma por buena", async () => {
  // success: "NOK" con 200 existe en esta API; tragárselo guardaría una página
  // vacía como si el listado estuviera al día.
  const fetch = async () => Response.json({ success: "NOK", payload: null, errors: [{ mensaje: "qué sé yo" }] });
  await assert.rejects(
    () => listar({}, { ticket, fetch }),
    (e: unknown) => e instanceof ErrorCompraAgil && e.status === 502,
  );
});

test("el detalle trae los campos que la guía no menciona y no se pierden", () => {
  const detalle: ItemCA = {
    ...itemCA("835727-312-COT26"),
    descripcion: "Construcción de estructura",
    entrega: { direccion_entrega: "Ignacio Carrera Pinto S/N", plazo_entrega_dias: 10 },
    id_orden_compra: null,
    resumen: { total_ofertas_recibidas: 4 },
  };
  const fila = filaCompraAgil(detalle);
  assert.equal(fila?.descripcion, "Construcción de estructura");
  assert.equal(fila?.plazo_entrega_dias, 10);
  assert.equal(fila?.direccion_entrega, "Ignacio Carrera Pinto S/N");
  assert.equal(fila?.total_ofertas, 4);
  // id_orden_compra va en la raíz; null es "todavía no hay OC", no un error.
  assert.equal(fila?.id_orden_compra, null);
});
