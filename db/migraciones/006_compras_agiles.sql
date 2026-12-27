-- Compra Ágil (API v2 de api2.mercadopublico.cl). Tabla propia y no una vista
-- de `licitaciones` porque el modelo no calza: acá hay cotizaciones y llamados,
-- no ofertas ni adjudicación, el monto es un disponible y no un estimado, y el
-- ciclo dura días y no meses.

create table compras_agiles (
  codigo              text primary key,
  nombre              text not null,
  id_estado           integer,
  estado              text,
  descripcion         text,
  organismo_nombre    text,
  organismo_rut       text,
  unidad_compra       text,
  region_codigo       integer,
  region              text,
  monto_disponible    numeric,
  moneda              text,
  -- 1 = primer llamado, 2 = segundo. El segundo se abre cuando el primero
  -- cierra sin cotizaciones suficientes.
  llamado             integer,
  total_ofertas       integer,
  plazo_entrega_dias  integer,
  direccion_entrega   text,
  id_orden_compra     text,
  fecha_publicacion   timestamptz,
  fecha_cierre        timestamptz,
  fecha_ultimo_cambio timestamptz,
  -- Respuesta completa, para no perder los campos que aún no se usan.
  detalle             jsonb,
  detalle_en          timestamptz,
  visto_en_listado    timestamptz,
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now(),
  busqueda tsvector generated always as (
    setweight(to_tsvector('es_sin_tildes', coalesce(nombre, '')), 'A') ||
    setweight(to_tsvector('es_sin_tildes', coalesce(descripcion, '')), 'B') ||
    setweight(to_tsvector('es_sin_tildes', coalesce(organismo_nombre, '')), 'C')
  ) stored
);

create index compras_agiles_busqueda_idx on compras_agiles using gin (busqueda);
create index compras_agiles_cierre_idx on compras_agiles (fecha_cierre);
create index compras_agiles_region_idx on compras_agiles (region);
create index compras_agiles_estado_idx on compras_agiles (estado);
-- Para elegir a cuáles pedirles el detalle: las que no lo tienen, primero.
create index compras_agiles_pendientes_idx on compras_agiles (detalle_en nulls first);

create table compras_agiles_productos (
  codigo_compra   text not null references compras_agiles (codigo) on delete cascade,
  correlativo     integer not null,
  codigo_producto text,
  nombre_producto text,
  descripcion     text,
  cantidad        numeric,
  unidad          text,
  primary key (codigo_compra, correlativo)
);

-- Rubro = segmento UNSPSC (2 primeros dígitos), igual que en `items`.
create index compras_agiles_productos_rubro_idx on compras_agiles_productos (left(codigo_producto, 2));

-- La cuota se cuenta aparte de la de licitaciones. Es el mismo ticket, pero no
-- sabemos si las dos API comparten las 10.000 diarias: la guía no lo dice y la
-- respuesta no trae cabeceras de cuota. Con dos columnas, cada ingesta respeta
-- su propio tope y además se puede exigir que la suma no pase un techo común,
-- que es lo prudente mientras no se sepa.
alter table consultas_api add column if not exists usadas_compra_agil integer not null default 0;
