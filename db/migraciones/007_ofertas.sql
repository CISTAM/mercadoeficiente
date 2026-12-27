-- Las ofertas de cada licitación: quién participó, a cuánto y si ganó.
--
-- Hasta ahora solo se guardaba el total mensual por proveedor
-- (`win_rate_proveedores`), que responde "cuántas gané" pero no "contra quién
-- perdí ni a qué precio". Eso último es lo que un proveedor de verdad pregunta,
-- y el dato ya pasaba por el agregador: se descartaba al cerrar el mes.
--
-- Una fila por (licitación, proveedor), NO por línea de producto: una oferta a
-- una licitación es una sola decisión comercial, y las líneas se suman. Son
-- ~315.000 filas en los nueve meses cargados (2026-04 a 2026-12), unos 100 MB
-- con índices sobre los 500 MB del plan gratis. Medido antes de escribir esto,
-- no estimado: `win_rate_proveedores` pesa 13 MB con 89.157 filas.

create table ofertas (
  codigo_licitacion text     not null,
  rut               text     not null,
  anio              smallint not null check (anio between 2000 and 2100),
  mes               smallint not null check (mes between 1 and 12),
  organismo         text,
  -- Suma de `MontoUnitarioOferta` de las líneas que ofertó. NO es el total de
  -- la oferta —el CSV no trae la cantidad por línea— pero sirve para comparar
  -- entre oferentes de la misma licitación, que es para lo que se usa.
  monto             numeric  not null check (monto >= 0),
  -- Líneas en que ofertó. Dos oferentes con distinto número de líneas no son
  -- comparables por `monto`, y la interfaz tiene que poder decirlo.
  lineas            integer  not null check (lineas > 0),
  -- Si alguna de sus líneas quedó seleccionada.
  gano              boolean  not null,
  -- Lo adjudicado a este proveedor en esta licitación (0 si no ganó).
  adjudicado        numeric  not null default 0 check (adjudicado >= 0),
  -- Cuántos de sus montos venían en notación científica: la fuente los redondeó
  -- a 2-3 cifras, así que son aproximados y la interfaz lo dice.
  aproximados       integer  not null default 0 check (aproximados >= 0),
  -- UNSPSC de su línea más cara, para decir qué vendía sin guardar todas.
  producto          text,
  -- Presupuesto de la licitación COMPLETA (`MontoEstimado`), repetido en cada
  -- oferta porque la fila es por oferente. En `agregados_licitaciones` este
  -- mismo número no sirve para medir si el organismo gasta lo que presupuesta:
  -- allá la fila es por producto y se compara el presupuesto entero contra lo
  -- adjudicado de un solo producto, lo que da una mediana de 0,078 medida
  -- sobre 80.453 grupos. Acá la comparación sí cierra: sumando `adjudicado`
  -- de todos los oferentes de una licitación se obtiene lo que se adjudicó de
  -- ese mismo presupuesto. Es nulo cuando el organismo no lo declaró.
  presupuesto       numeric  check (presupuesto is null or presupuesto >= 0),
  -- La clave NO lleva el mes: una misma licitación aparece en el CSV de varios
  -- meses, porque se publica en uno y se adjudica en otro, y eso es la misma
  -- oferta vista dos veces. Incluir el mes la contaría dos veces y diría que el
  -- proveedor ofertó el doble. Al cargar se conserva la versión más nueva.
  primary key (codigo_licitacion, rut)
);

-- "Mis licitaciones, de la más nueva a la más vieja": el acceso principal.
create index ofertas_rut_idx on ofertas (rut, anio desc, mes desc);
-- Para borrar y reinsertar el mes al reprocesar, como hacen los otros agregados.
create index ofertas_mes_idx on ofertas (anio, mes);

-- Nombre de cada proveedor, aparte y no en cada oferta: son 34.319 proveedores
-- contra 315.000 ofertas, así que repetir el nombre costaría ~12 MB para nada.
-- Sin esto, "perdiste contra 76.830.090-9" no le dice nada a nadie.
create table proveedores (
  rut    text primary key,
  nombre text not null,
  -- Cuándo se vio por última vez: el nombre se actualiza si la fuente lo cambia.
  visto  timestamptz not null default now()
);
