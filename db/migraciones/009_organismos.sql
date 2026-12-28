-- Nombre de cada organismo comprador (Fase 7, paso 8).
--
-- Hasta ahora el nombre salía de la tabla `licitaciones`, que lo trae desde la
-- API de Mercado Público. Medido en producción: `ofertas` tiene 1.083
-- organismos distintos y `licitaciones` solo SEIS de ellos, porque esa tabla
-- guarda las licitaciones que se consultaron por la API (las vigentes), no el
-- histórico completo del CSV. Sin esta tabla, la página de un proveedor dice
-- "Organismo 113255" en vez de cómo se llama.
--
-- Aparte y no como columna de `ofertas`, por lo mismo que `proveedores`:
-- repetir el nombre en 315.000 filas costaría megabytes para nada.
create table organismos (
  codigo text primary key,
  nombre text not null,
  -- Cuándo se vio por última vez: el nombre se actualiza si la fuente lo cambia.
  visto  timestamptz not null default now()
);
