-- Las Compras Ágiles que ganó cada proveedor (Fase 7, paso 9).
--
-- Hasta ahora el historial de un proveedor salía solo de `ofertas`, que viene
-- del CSV de LICITACIONES. Una Compra Ágil ganada no está ahí, así que la ficha
-- de un proveedor que había ganado una decía "0 ganadas", que es falso aunque
-- cada número por separado fuera cierto.
--
-- El dato estaba en el CSV de órdenes de compra, con una bandera `EsCompraAgil`
-- explícita, pero `agregados_ordenes` agrupa por producto, organismo y mes sin
-- guardar quién vendió, así que el proveedor se descartaba al cargar.
--
-- El RUT sale de `RutSucursal`, NO de `CodigoProveedor`: esa última columna es
-- un código interno de ChileCompra (ej. 2075748), no un RUT. Buscar por ahí da
-- cero coincidencias sin ningún error, que es la peor forma de fallar.
-- Verificado: `RutSucursal` viene en 399.277 de 399.401 filas de 2026-5.
--
-- SOLO Compra Ágil, no toda orden de compra. Medido en 2026-5: 137.277 órdenes,
-- de ellas 55.595 ágiles (40,5 %). Guardarlas todas serían ~1,24 millones de
-- filas en los nueve meses, unos 228 MB sobre los 500 del plan, y las de
-- licitación ya están cubiertas por `ofertas`, que además trae las PERDEDORAS.
-- Solo las ágiles son ~500.000 filas, unos 75 MB.
create table compras_ganadas (
  codigo_orden text primary key,
  -- Canónico, sin puntos: la fuente mezcla "78.307.503-2" y "78307503-2".
  rut          text     not null,
  anio         smallint not null check (anio between 2000 and 2100),
  mes          smallint not null check (mes between 1 and 12),
  organismo    text,
  nombre       text,
  -- `MontoTotalOC_PesosChilenos`: el total de la orden, con cantidad incluida.
  -- A diferencia de `ofertas.monto`, que es la suma de precios UNITARIOS, este
  -- sí es plata de verdad y se puede sumar.
  monto        numeric  check (monto is null or monto >= 0),
  moneda       text,
  -- "Aceptada", "Cancelada", etc. Una orden cancelada no es una venta.
  estado       text,
  -- UNSPSC de su línea más cara, para decir qué vendió.
  producto     text,
  -- La cotización de la que viene (`3596-302-COT26`), sacada del nombre de la
  -- orden. Permite enlazar la venta con la compra ágil que la originó.
  cotizacion   text,
  -- Si el monto venía en notación científica: la fuente lo redondeó a 2-3
  -- cifras y la interfaz tiene que poder decir que es aproximado.
  aproximado   boolean  not null default false,
  fecha_envio  date
);

-- "Mis compras ganadas, de la más nueva a la más vieja": el acceso principal.
create index compras_ganadas_rut_idx on compras_ganadas (rut, anio desc, mes desc);
-- Para borrar y reinsertar el mes al reprocesar, como los otros agregados.
create index compras_ganadas_mes_idx on compras_ganadas (anio, mes);
