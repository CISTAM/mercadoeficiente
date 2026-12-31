# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato sigue [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) y el proyecto usa [SemVer](https://semver.org/lang/es/).

## [5.26.1] - 2026-12-31

### Changed

- **`PLAN.md` registra el resultado del diagnóstico y descarta la sospecha que lo motivó.** El listado de "activas" sí trae fecha de cierre (4.634 de 4.651 publicadas), así que el criterio del 5.25.3 funciona: los 15 primeros de la cola son licitaciones abiertas de verdad. El "0 abiertas" de `/organismo` era caché, no datos: la página tiene `revalidate = 3600` y la versión servida se había generado antes de que entraran las abiertas. Queda anotada la lección: antes de diagnosticar un número del sitio, mirar `Age` y `X-Vercel-Cache`.

## [5.26.0] - 2026-12-31

### Added

- **`npm run diagnostico-cola` y el workflow `Diagnóstico`**, para mirar desde GitHub Actions qué tiene la base y qué elige la cola de detalles. Solo lee. Nace de que la ingesta pasó a traer 211 detalles por corrida y el directorio siguió mostrando "0 abiertas": las licitaciones con detalle guardado están todas cerradas o adjudicadas, y las que el buscador muestra como abiertas no tienen detalle (sus organismos responden "No encontramos"). La sospecha a confirmar es que el listado de "activas" marca como publicadas licitaciones ya cerradas y no trae su fecha de cierre, con lo que el criterio que prioriza las abiertas no distingue nada. El script cuenta las abiertas de verdad (con fecha y futura) frente a las que lo parecen por tener la fecha nula, desglosa los estados y muestra los 15 primeros de la cola en su orden real.

## [5.25.3] - 2026-12-31

La ingesta ya entra 220 detalles por corrida, pero los estaba gastando en licitaciones ya cerradas.

### Fixed

- **La cola de detalles pedía primero lo ya cerrado.** El orden era `fecha_cierre asc`, que con licitaciones vencidas en la base significa el pasado más lejano: la corrida de 300 consultas detalló 220 licitaciones y el directorio siguió mostrando "0 abiertas · 6 en total". El comentario decía "cierre más próximo primero", que era la intención, pero sin descartar las vencidas el más próximo es el que cerró hace más tiempo. Ahora van primero las que el sitio puede mostrar como abiertas (`codigo_estado = 5` y cierre en el futuro) y después el resto. El estado y la fecha de cierre vienen del listado, así que se puede priorizar sin tener el detalle.
- **El resumen culpaba a la API cuando el que se acababa era el presupuesto.** Una corrida que gastaba sus 300 consultas terminaba con `"cortadaPor":"Mercado Público respondió 429 tras 3 reintentos"` si el presupuesto se agotaba durante una espera. Ahora dice `presupuesto agotado`, que es lo que pasó.

## [5.25.2] - 2026-12-31

Medido en producción lo de 5.25.1: el 429 era de ráfaga y se arregló, pero apareció otra causa de corte.

### Fixed

- **Un código cuyo detalle la API nunca entrega bloqueaba la ingesta entera.** En la primera corrida a mano, `643-57-LE26` respondió 500 en los cuatro intentos y cortó la corrida con 8 detalles hechos. Como la cola pide primero las licitaciones sin detalle, ese mismo código volvía a salir el primero en cada corrida: una licitación rota en la API bastaba para dejar el sitio sin datos indefinidamente. Ahora un 5xx que persiste tras los reintentos marca esa licitación y sigue con la siguiente; las publicadas vuelven a la cola a las 24 horas de todos modos. Un 429 que persiste sí corta, porque ahí insistir no sirve. Si la API entera está caída, los errores seguidos cortan igual.

### Added

- **`saltadas` en el resumen de la corrida**: cuántas licitaciones se dejaron de lado porque la API no entrega su detalle.
- `apiFalsa` recibe la URL en `fallarCon`, para poder fallar en un código concreto y no en cualquiera.

## [5.25.1] - 2026-12-31

La ingesta de licitaciones se cortaba al primer 429 y entraban 2 o 3 detalles por corrida.

### Fixed

- **Un 429 mataba la corrida entera.** La API de Mercado Público no limita solo por día (10.000 consultas por ticket): también por ráfaga, y responde 429 habiendo gastado tres consultas. Las últimas ocho corridas murieron así, a cualquier hora, con 1 a 7 detalles cada una y el 98% del presupuesto sin usar. Ahora un 429 o un 5xx espera y reintenta el mismo código, duplicando la espera (5 s, 10 s, 20 s), y solo corta si persiste tras los reintentos. Era el motivo de que el directorio mostrara "0 abiertas" en todas las filas: el listado guarda 3.410 licitaciones activas, pero el organismo, la región y el monto solo vienen del detalle.

### Changed

- **La pausa entre consultas sube de 400 ms a 1 s**, el ritmo que la API aguanta según quienes la usan. A 2,5 consultas por segundo el 429 llegaba enseguida; 300 consultas a 1 s son 5 minutos de corrida, dentro de los 30 del job.

### Added

- **`INGESTA_PAUSA_MS`, `INGESTA_REINTENTOS` e `INGESTA_ESPERA_MS`**, y el input `pausa_ms` en el workflow, para medir hasta dónde llega la API sin cambiar código ni esperar al cron.
- **`esperas` en el resumen de la corrida**: cuántas veces tuvo que esperar por un 429. Es el número que dice si el ritmo está bien elegido.

## [5.25.0] - 2026-12-31

Cumplimiento de las políticas de AdSense, después de revisar el sitio en producción contra ellas.

### Fixed

- **El script de AdSense cargaba en páginas sin contenido.** Estaba en `app/layout.tsx`, así que viajaba en todas las respuestas, incluidas el 404, la página de error y `/mi-lista` mientras todavía lee el perfil del navegador. Con los Auto ads activados (lo están para este sitio), Google coloca anuncios donde encuentra el script, y su política los prohíbe en pantallas sin contenido. Ahora lo monta cada página que sí tiene contenido, con `components/Anuncios.tsx`. Filtrar por ruta no servía: la URL de un 404 es cualquiera. El `<meta google-adsense-account>` se queda en el layout, porque es lo que verifica el sitio y no muestra nada.
- **Las páginas de producto decían "Organismo 1667479" en vez del nombre.** `obtenerProducto` buscaba los nombres en `licitaciones`, que solo trae lo vigente de la API, cuando sus agregados vienen del histórico del CSV y esos organismos están en la tabla `organismos` (~1.100). Pasa a usar `nombresDeOrganismos`, que ya consultaba las dos, como hace el resto del sitio.
- **Todos los `canonical` y las 5.041 URLs del sitemap apuntaban a una redirección.** `URL_SITIO` era `https://www.mercadoeficiente.cl`, pero Vercel sirve el ápice y responde 307 desde `www`. Es la misma lección que la extensión ya tenía escrita en `extension/fondo.js`.

### Added

- **Correo de contacto visible**, en "Acerca de", en la política de privacidad y en el pie de todas las páginas. No había ninguno: solo enlaces a geopolis.cl, y la falta de contacto es causa frecuente de rechazo en la revisión.

### Changed

- **Las páginas `/producto/<unspsc>` sin nombre de producto salen del sitemap y llevan `noindex`.** Eran 5.000 de las 5.041 URLs ofrecidas y se titulan "Cuánto se paga por Producto UNSPSC 30201903", porque el nombre sale de `items` y esa tabla la llena la ingesta por API, que sigue sin ticket. Miles de plantillas con título numérico es contenido de poco valor para un buscador y para AdSense. Las páginas siguen existiendo y respondiendo con sus precios; solo dejan de ofrecerse, y vuelven solas al sitemap en cuanto `items` traiga los nombres, sin tocar código.

## [5.24.1] - 2026-12-28

### Fixed

- **La carga histórica programada iba a llenar la base y dejarla en solo lectura.** Su rango por defecto era `2022-1`, o sea 45 meses hacia atrás, pero eso ya no cabe. Medido en producción con los nueve meses de 2026-4 a 2026-12 cargados: la base ocupa **442 MB de los 500** del plan gratis de Supabase, así que quedan 58 MB, y **cada mes nuevo pesa unos 44 MB** sumando sus cuatro tablas (`compras_ganadas` ~16 MB, `agregados_ordenes` ~17 MB, `ofertas` ~8,5 MB, `agregados_licitaciones` ~3 MB). Cabe **un** mes más, no cuarenta y cinco. El valor por defecto pasa a `2026-4` y el porqué queda escrito en el propio workflow, con los números, para que nadie lo baje sin liberar espacio antes.
- **En la tabla de Compras Ágiles el organismo salía como "Organismo 115302"** mientras la de licitaciones, justo debajo, decía "I MUNICIPALIDAD DE PAPUDO". La consulta de nombres recibía los códigos del historial y de la lista de organismos, pero no los de las compras ágiles. Visto en producción, no en las pruebas.
- **La corrida del 2026-12-28 17:15 UTC se canceló** por lo anterior. Es idempotente y reanudable, así que no se perdió nada de lo cargado.

### Changed

- **La proyección de tamaño de `compras_ganadas` se quedó corta a la mitad.** En el PR #40 se estimaron ~75 MB para ~500.000 filas y resultaron **144 MB para 552.124**, porque la estimación usó el tamaño por fila de `ofertas` (~150 bytes) y esta tabla pesa ~273: la columna `nombre` sola ocupa **41 MB** y los índices, 37 MB. El bloat medido es moderado (10-15 %), así que el tamaño es real y no basura por reprocesar. Queda anotado para no volver a proyectar con el tamaño por fila de otra tabla.

## [5.24.0] - 2026-12-28

### Added

- **Las Compras Ágiles ganadas aparecen en la ficha del proveedor** (`db/migraciones/010_compras_ganadas.sql`, `lib/agregadosOrdenes.ts`, `lib/proveedor.ts`, `app/proveedor/[rut]/page.tsx`). Hasta ahora el historial salía solo de `ofertas`, que viene del CSV de **licitaciones**, así que un proveedor con Compras Ágiles ganadas veía "0 ganadas": cada número era cierto por separado y el conjunto, falso. Caso que lo destapó: una Compra Ágil de $5.000.000 en Papudo, orden `3596-405-AG26`, que estaba en los datos públicos y no aparecía en ninguna parte.
- **El RUT se lee de `RutSucursal`, no de `CodigoProveedor`.** Esa última columna es un **código interno de ChileCompra**, no un RUT: buscar un RUT ahí devuelve cero coincidencias **sin ningún error**, que es la peor forma de fallar. Costó un pase completo del CSV de mayo (399.401 filas, cero resultados) descubrirlo. `RutSucursal` viene en 399.277 de esas filas.
- **La cotización se saca del nombre de la orden** (`cotizacionDeNombre`). ChileCompra escribe el código de la compra ágil dentro del nombre —"… compra ágil: 3596-302-COT26"— y no en una columna propia, así que sin esto la venta no se puede enlazar con la compra que la originó.

### Changed

- **La ficha ya no dice "0 ganadas" a secas**: separa "licitaciones ganadas" de "Compras Ágiles ganadas", con su monto vendido, y explica que son dos caminos distintos para venderle al Estado. **El monto vendido no suma las órdenes canceladas**, pero esas órdenes **sí aparecen en la lista**: el proveedor las ganó y después se cayeron, y esconderlas sería tan engañoso como sumarlas.
- **Un proveedor que solo ganó Compras Ágiles ya tiene ficha.** Antes la página exigía `ofertadas > 0` y le habría devuelto 404 a quien nunca ofertó a una licitación pero sí le vendió al Estado.
- **Solo se guardan las órdenes de Compra Ágil, no todas.** Medido en 2026-5: 137.277 órdenes, de ellas **55.595 ágiles (40,5 %)**. Guardarlas todas serían ~1,24 millones de filas en los nueve meses, unos **228 MB** sobre los 500 del plan; solo las ágiles, ~500.000 filas y unos 75 MB. Las de licitación ya están cubiertas por `ofertas`, que además trae las **perdedoras**, así que guardarlas acá sería duplicar con menos información.
- **La tabla de Compra Ágil no promete comparar precios**, y lo dice: la fuente publica la orden del que ganó, no las cotizaciones que perdieron. A cambio, su monto **sí es plata de verdad** (total de la orden, con cantidades), a diferencia de `ofertas.monto`, que es una suma de precios unitarios.

## [5.23.0] - 2026-12-28

### Fixed

- **La extensión no funcionaba en ninguna ficha: pedía permiso para un dominio que redirige.** `host_permissions` y la URL del service worker eran `https://www.mercadoeficiente.cl`, pero el sitio responde **307 hacia el apex** (verificado con curl contra producción), y un `fetch` que sigue un redirect a un host fuera de `host_permissions` falla sin pintar nada. Ahora la petición va directo a `https://mercadoeficiente.cl` y el manifiesto declara los dos hosts. Una prueba fija la URL para que no vuelva.
- **La extensión no detectaba las licitaciones cuyo tipo lleva un dígito** (`3540-93-L126`, `750-1-L124`). El patrón de búsqueda del script de contenido exigía exactamente dos dígitos tras las letras, pero el tipo puede ser `L1`, `B2` o `H2` y el sufijo queda en tres cifras. El servidor sí aceptaba esos códigos, así que la extensión simplemente no pintaba nada en esas fichas. Una prueba compara ahora el patrón del archivo real de la extensión contra `PATRON_CODIGO`.
- **Toda ficha de Compra Ágil devolvía 502.** `obtenerFicha` consulta la API de **licitaciones**, que no conoce los códigos `-COT`, así que `/api/panel/2407-799-COT26` respondía "No se pudo consultar Mercado Público" aunque esa compra estuviera guardada desde hacía días. El endpoint ahora reconoce el código y lo resuelve desde `compras_agiles`.
- **El monto de una compra ágil salía como texto en el JSON del panel.** Postgres devuelve `numeric` como string y el tipo prometía `number | null`: el panel recibía `"6000000"`. Se convierte al leer, que es donde el tipo se compromete.

### Added

- **`obtenerCompraAgil`** (`lib/compraAgil.ts`) y **`panelDeCompraAgil`** (`lib/panel.ts`): el panel de una compra ágil, con lo que la distingue de una licitación. El monto es el **disponible** que publica el organismo, un tope y no un estimado, así que se rotula distinto y **no se le desglosa IVA**, porque la fuente no declara si lo incluye. Muestra además las ofertas recibidas, que las licitaciones no publican hasta cerrar.
- **El bloque "¿A qué precio se adjudica?" y "¿Cómo compra este organismo?" dentro de Mercado Público** (`competenciaDePanel`). Es el mismo de la ficha del sitio, con los mismos números: verificado contra `3540-93-L126`, donde panel y página dan $997.576 a $3.676.384, "gana la más barata 52 %" contra el 47 % del mercado, 77 % del presupuesto, 16 % sin adjudicar y 3,6 oferentes. Incluye el aviso cuando el rango es demasiado ancho para servir.

### Changed

- **Extensión 0.2.0.** Sigue sin pedir permisos sobre el portal ni permisos extra, sin `innerHTML` y con el panel en un `shadow DOM` cerrado; una prueba lo comprueba sobre el manifiesto real.

## [5.22.0] - 2026-12-27

### Added

- **Página de un proveedor** (`app/proveedor/page.tsx`, `app/proveedor/[rut]/page.tsx`). Con el RUT basta y no hace falta cuenta: qué ofertó, qué ganó, contra quién perdió y a qué precio, licitación por licitación. Es el equivalente a `history`, `versus` y `competitors` de oferente.cl. El RUT se valida con su dígito verificador y la entrada redirige al formato canónico, así que un error de tecleo no genera una página 404 por cada variante.
- **"Cuando perdió, ¿fue por precio?"**, el bloque central de esa página. Dice en cuántas de las perdidas ofertó **más barato que quien ganó**, al lado de la referencia del mercado. La página NO lo presenta como irregularidad y lo dice explícitamente: las bases ponderan además calidad técnica, experiencia y plazos, y es legítimo que gane una oferta más cara con mejor evaluación; este dato no distingue esos casos de los que no la tienen, y para saberlo hay que leer el acta de evaluación. Lo que sí permite es comparar un caso contra lo normal.
- **Tabla `organismos`** (`db/migraciones/009_organismos.sql`) con el nombre de cada organismo comprador, llenada desde el CSV (`NombreOrganismo`). Hacía falta porque el nombre salía de la tabla `licitaciones`, que trae lo consultado por la API: medido en producción, `ofertas` tiene **1.083 organismos distintos y `licitaciones` solo seis de ellos**, así que la página decía "Organismo 113255" en vez de cómo se llama. Va aparte y no como columna de `ofertas` por lo mismo que `proveedores`: repetir el nombre en 315.000 filas costaría megabytes para nada.
- **`nombresDeOrganismos`** (`lib/directorio.ts`): resuelve muchos códigos en **una** consulta. El historial de un proveedor trae decenas de organismos y `obtenerOrganismo` consulta de a uno; en serie serían decenas de viajes, y en paralelo no es opción porque el pooler en modo transacción deja colgadas las consultas que comparten conexión.

### Fixed

- **Un nombre de organismo que no se puede resolver ya no tumba la ficha del proveedor.** Encontrado en pantalla y no por las pruebas: con la migración 009 todavía sin aplicar, la consulta falla, el `try` de la página la convertía en `notFound()` y **toda la página devolvía 404**. Resolver un nombre es cosmético —la interfaz muestra el código como respaldo y sigue enlazando a `/organismo/[codigo]`— así que ahora va en su propio `try`. Sin esto, la página habría estado caída entre el despliegue y la recarga de datos.

### Changed

- **El agregador guarda el nombre del organismo** (`lib/agregadosLicitaciones.ts`). La lectura va **antes** del `continue` que descarta las líneas sin oferente: una línea sin postulantes no genera oferta pero sí dice cómo se llama el organismo. La columna es opcional, así que un encabezado que no la traiga sigue funcionando. **Requiere reprocesar los meses** para llenar la tabla.

## [5.21.0] - 2026-12-27

### Added

- **"Cómo se gana esta licitación" en la ficha** (`components/ComoSeGana.tsx`, `lib/competencia.ts`, `app/licitacion/[codigo]/page.tsx`, `app/globals.css`). Es el bloque que oferente.cl muestra arriba del detalle, con dos diferencias: cada número dice **de cuántas licitaciones sale** y no hace falta cuenta para verlo. Trae a qué precio se adjudica el producto —rango intercuartil de lo adjudicado sobre el presupuesto, traducido a pesos con el monto de esta licitación— y cómo compra el organismo: si gana la oferta más barata, cuánto del presupuesto adjudica, cuántas termina sin adjudicar y cuántas empresas suelen ofertar. "Gana la más barata" se compara contra el promedio del mercado, porque un 54 % pelado no dice si es mucho o poco.
- **Aviso cuando el rango de precios es demasiado ancho para servir.** Verificado en una licitación real del Ejército (`3540-93-L126`): 20 licitaciones del mismo producto dieron un rango del **22 % al 80 %** del presupuesto, casi cuatro veces de ancho. El rango es el que es y estrecharlo sería inventar, pero un número así no permite decidir un precio, así que la pantalla lo dice en vez de presentarlo como una guía.
- **`lib/competencia.ts`: tres consultas sobre `ofertas`.** `rangoDeAdjudicacion` usa `adjudicado` y no `monto` porque son cosas distintas: `monto` es la suma de los precios **unitarios** ofertados y el CSV no trae la cantidad, así que dividirlo por el presupuesto no da una fracción de nada. `comoCompra` mide "ganó la más barata" **solo entre ofertas que cubren las mismas líneas** que la ganadora. Ninguna publica nada bajo cinco licitaciones: con tres, el cuartil alto y el bajo son dos puntos sueltos.

### Changed

- **Los meses recientes no entran en las estadísticas de resultados** (`MESES_MADUROS`, tres meses). No es una preferencia: medido en producción, la fracción de grupos sin nada adjudicado sube parejo hacia el presente —21,4 % en 2026-04, 28,2 % en 2026-09, 49,7 % en 2026-11 y **75,4 % en 2026-12**— porque "sin adjudicar" en un mes reciente significa casi siempre "todavía no se adjudica". Sin el filtro, la ficha diría que el organismo deja desierta tres de cada cuatro licitaciones. Con él, el número cae al 16-32 % según el organismo, el mismo vecindario que publica oferente.cl.
- **Los montos adjudicados absurdos se descartan por sobre un billón** (`TOPE_ADJUDICADO`). Son 6 grupos de 117.541 cuyos montos suman más que el PIB mundial; el peor, 6,889e15, es exactamente 83.000.000², como si la cantidad de la línea se hubiera llenado con el precio. Sacando solo esos, septiembre de 2026 da $480.382.315.964, que reproduce la cifra medida a mano sobre el CSV. Un corte más agresivo —descartar lo que supere cien veces su presupuesto— saca 105 grupos y baja el total un 30 %, o sea corta datos buenos.

## [5.20.0] - 2026-12-27

### Added

- **El presupuesto de cada licitación, en la tabla `ofertas`** (`db/migraciones/008_presupuesto_en_ofertas.sql`, `lib/agregadosLicitaciones.ts`). Va en una migración nueva y no editando la 007, que ya está en `main`: `schema_migraciones` registra por nombre de archivo, así que un entorno que ya la hubiera aplicado nunca vería el cambio. Es el `MontoEstimado` de la licitación completa, repetido en cada oferta porque la fila es por oferente. Responde "¿este organismo adjudica lo que presupuesta?", que **`agregados_licitaciones` no puede responder**: allá la fila es por producto, así que la razón compara el presupuesto entero contra lo adjudicado de un solo producto. Medido en producción sobre 80.453 grupos, esa razón da una **mediana de 0,078**, que parece "pagan el 8 % de lo que presupuestan" y en realidad es un artefacto de dividir peras por manzanas. En `ofertas` la comparación cierra: sumando el adjudicado de todos los oferentes de una licitación se obtiene lo que se adjudicó de ese mismo presupuesto. Es nulo cuando el organismo no lo declaró, nunca cero, para no arruinar los promedios.

## [5.19.0] - 2026-12-27

### Added

- **Las ofertas de cada licitación: quién participó, a cuánto y si ganó** (`db/migraciones/007_ofertas.sql`, `lib/agregadosLicitaciones.ts`). Hasta ahora solo se guardaba el total mensual por proveedor, que responde "cuántas gané" pero no "contra quién perdí ni a qué precio", que es lo que un proveedor realmente pregunta. El dato ya pasaba por el agregador y se descartaba al cerrar el mes. La tabla `ofertas` lleva **una fila por (licitación, proveedor)** y no por línea de producto, porque ofertar a una licitación es una sola decisión comercial: las líneas se suman en `monto` y se cuentan en `lineas`. Se guarda además el UNSPSC de su línea más cara, lo adjudicado, y cuántos de sus montos venían en notación científica. `proveedores` guarda el nombre aparte: son 34.319 nombres contra 315.000 ofertas, así que repetirlo costaría ~12 MB para nada, y sin él "perdiste contra 76.830.090-9" no le dice nada a nadie.
- **`lib/proveedor.ts`: la historia de un proveedor desde su RUT**, que es el equivalente a `competitors`, `versus`, `insight` e `history` de oferente.cl, pero sin cuenta. Cuatro consultas: resumen (ofertadas, ganadas, tasa, adjudicado), historial con quién ganó cada licitación y a cuánto, competidores ordenados por cuántas veces le ganaron, y organismos donde compite. **La comparación de precios solo se hace entre ofertas con el mismo número de líneas**: `monto` es la suma de los precios unitarios, así que quien ofertó a 3 de 5 líneas suma menos sin ser más barato, y compararlos diría "ofertaste más barato" de alguien que simplemente ofertó a menos cosas. El resumen informa cuántas perdidas son comparables, en vez de callar la diferencia.
- **`canonizarRut`** (`lib/perfil.ts`): la forma en que se guarda un RUT en la base, sin puntos y con la K en mayúscula. No valida el dígito verificador, a diferencia de `normalizarRut`: un RUT mal digitado en el CSV es la oferta de un proveedor real y descartarla perdería el dato.

### Fixed

- **Una misma licitación aparece en el CSV de varios meses**, porque se publica en uno y se adjudica en otro, así que el par (licitación, proveedor) choca entre archivos. La clave de `ofertas` **no lleva el mes**: es la misma oferta vista dos veces, no dos ofertas, e incluir el mes diría que el proveedor ofertó el doble. Al cargar se hace upsert y se conserva **la versión más nueva**, con una condición explícita y no por orden de llegada: la carga histórica retrocede del mes actual hacia atrás, así que sin ella un archivo viejo devolvería a "abierta, sin ganador" una licitación ya adjudicada. Lo pilló CI, no el diseño.
- **El historial del proveedor en "Mi lista" nunca devolvió nada, desde que se escribió** (`lib/agregadosLicitaciones.ts`, `app/api/lista/route.ts` por la vía del dato). `/api/lista` normaliza el RUT de la cabecera a `78307503-2` y la base lo guardaba como `78.307.503-2`, tal como lo escribe la fuente, así que la consulta buscaba un RUT que no existía. Medido sobre los datos reales: de los 89.157 RUT guardados, **89.020 traían puntos y 137 no**, y **3.585 terminaban en `k` minúscula**. El error estaba tapado por el de 5.18.0: aunque el RUT hubiera calzado, las victorias estaban todas en cero, así que el resultado vacío no llamaba la atención. Ahora el RUT se canoniza **al ingerir**, de modo que la base guarda una sola forma, y `winRateDeProveedor` canoniza también lo que recibe.

### Changed

- **Hay que reprocesar los meses cargados para que `ofertas` se llene**, con la casilla "forzar" de la carga histórica. La migración crea las tablas vacías: el dato está en los CSV, no en la base. Mientras no se reprocese, las consultas de `lib/proveedor.ts` devuelven ceros, que es su comportamiento declarado para un RUT sin ofertas y no un error.

## [5.18.1] - 2026-12-27

### Changed

- **`PLAN.md`: el corte de despliegues de Vercel estaba mal diagnosticado, y ya está arreglado.** No empezó el 22 de diciembre sino el **27 a las 15:24**, entre el PR #22 y el PR #23, que es justo cuando el repo se trasladó de `dannlebeau` a `CISTAM`. El diagnóstico anterior se apoyaba solo en los despliegues que Vercel registra en GitHub, y resulta que un despliegue puede no quedar registrado ahí: producción servía la 5.12.0, no la 5.5.0 que decían esos registros. Se comprueba probando rutas que existan en una versión y no en la otra —`/producto/[unspsc]` responde 200 y `/mi-lista` da 404—, no mirando la API de deployments. El proyecto quedó reconectado a `CISTAM/mercadoeficiente` en el panel de Vercel; no hubo nada que cambiar en el código. Quedan anotadas las dos trampas de salida: *Redeploy* reconstruye el commit viejo aunque el build salga verde, y reconectar no despliega por sí solo, así que son los 26 commits atrasados los que se van con el primer merge posterior.

## [5.18.0] - 2026-12-27

### Fixed

- **Nadie ganaba nunca: el win rate de todos los proveedores estaba en cero** (`lib/agregadosLicitaciones.ts`). La columna que dice si una oferta fue la elegida no trae `"Si"`/`"No"`, que era lo que suponía el lector genérico: trae `"Seleccionada"` y `"No Seleccionada"`. Como no las entendía, las daba todas por perdidas. El daño: `win_rate_proveedores` con `ganadas` en cero en sus **89.157 filas**, de abril a diciembre de 2026, y `agregados_licitaciones` con `adjudicado` en cero en las **117.541**. Nada fallaba, porque un cero no se cae; y las pruebas pasaban, porque usaban un CSV inventado con los valores que suponíamos. Verificado contra el archivo real: en septiembre de 2026 hubo 9.018 ofertas ganadoras de 36.059 (25%) y `$480.382.315.964` adjudicados donde la base decía cero.
- **La comparación es por el texto entero, no por contenerlo.** `"No Seleccionada"` **contiene** `"Seleccionada"`, así que un `includes` habría dado por ganador a todo el mundo: el error opuesto y peor, porque un 100% de victorias es más creíble que un 0%. Hay una prueba que lo fija.

### Added

- **Si no se entiende ningún valor de esa columna, la carga se cae en vez de guardar ceros** (`lib/agregadosLicitaciones.ts`). Es el guardarraíl que faltaba: el error anterior sobrevivió nueve meses justamente porque no fallaba nada. El mensaje nombra los valores que no se entendieron y manda al diagnóstico. Lo que delata al lector roto es que la columna sea ilegible, **no** que nadie gane: un mes de puras ofertas perdedoras es un dato legítimo —licitaciones sin adjudicar, desiertas, revocadas— y una primera versión de este guardarraíl se caía ahí, rompiendo dos pruebas que ya existían. Quedó fijado con pruebas por los dos lados.
- **`scripts/diagnosticoColumnas.ts` y el workflow "Diagnóstico de columnas"**: miran qué columnas y qué valores trae de verdad un CSV de Datos Abiertos, leyendo en streaming y sin guardar nada en disco. Es lo que pilló este error y lo que evita el siguiente: el código aceptaba varios nombres por columna y nunca supimos cuál existía. Las ocho columnas que usa el agregador quedaron **verificadas** contra `lic-da/2026-11.zip` (110 columnas en total); el comentario que las daba por no verificadas desde el 2026-12-22 ya no aplica.
- **`HISTORICO_FORZAR` y la casilla "forzar" en la carga histórica** (`lib/cargaHistorica.ts`, `scripts/cargaHistorica.ts`, `.github/workflows/carga-historica.yml`). Sin esto los meses ya cargados no se pueden rehacer: cuando cambia el código que agrega, los datos guardados quedan mal pero el archivo no cambió, así que su ETag tampoco, y la carga se saltaría justo los meses que hay que corregir.

### Changed

- **Las pruebas de agregación usan los valores reales del CSV**, no los inventados (`tests/unidad.test.ts`). Esa era la causa de que el error pasara desapercibido. Se siguen aceptando `"Si"`/`"No"` por si el formato vuelve a cambiar, y hay prueba de eso también.

## [5.17.2] - 2026-12-27

### Changed

- **`PLAN.md`: Compra Ágil ya está cargada en producción, verificada con datos reales.** La ingesta se disparó a mano y dejó 1.888 compras ágiles abiertas (1.846 con cierre por delante), 112 con detalle y 238 productos, sin errores; con eso quedaron creadas las tablas de la migración `006`, que hasta ahora no existían en la base. El paso 6 de la Fase 7 se había dado por bueno interceptando la respuesta de `/api/lista` con CDP, justamente porque la tabla faltaba; ahora se comprobó sin interceptar nada, con el sitio construido en local contra la base de verdad. Se anotó también que el corte de despliegues de Vercel sigue igual al 2026-12-27 21:40 UTC, con un matiz que antes no se podía afirmar: los datos ya están, así que lo único que falta para que se vean es el despliegue.

## [5.17.1] - 2026-12-27

### Fixed

- **Una ficha de licitación ya no se cae entera cuando Mercado Público no responde** (`lib/ficha.ts`, `lib/busqueda.ts`). Hasta ahora, si una licitación no tenía su detalle guardado —el caso común: el detalle se pide con presupuesto, el listado llega siempre— la ficha dependía de una consulta en vivo a la API, y si esa consulta fallaba el visitante veía "Algo falló al cargar la página" aunque la base tuviera guardados el nombre, el organismo, la región, el monto y la fecha de cierre. Reproducido contra producción el 2026-12-27: 16 de 60 fichas abiertas en serie respondieron 500, y las mismas 16 respondieron 200 al rato, así que el fallo es de la API y no de un dato en particular. Ahora, cuando la API no responde, la ficha se arma con lo guardado y se dice en pantalla qué falta; el error solo se propaga si no hay nada que mostrar, y una licitación que no existe sigue siendo 404 y no un 500.
- **La ficha parcial no afirma lo que no sabe.** Sin detalle, un monto vacío no es "el organismo no informó un monto estimado" sino "no lo tenemos guardado", y un "N/A" en las fechas de preguntas no quiere decir que no existan. Cada caso lo dice con esas palabras y manda a la ficha oficial, porque una ficha incompleta que suena completa es peor que un error honesto. En el JSON de `GET /api/panel/[codigo]`, `fuente` tiene un valor nuevo, `base-parcial`, junto a los que ya tenía.
- **El contenido estaba pegado a la cabecera en todas las páginas** (`app/globals.css`). `main` lleva también la clase `.contenedor`, y esa clase gana por especificidad: su `padding: 0 20px` borraba el `padding: 28px 0 56px` de la regla `main`, así que el aire de arriba nunca se aplicó. Se corrige apuntando a `main.contenedor`.
- **El logotipo del pie no se leía, y en tema oscuro no se veía** (`app/globals.css`). Es un cuadrado de 1200 px con el logotipo en una franja del centro: recortado en un círculo de 44 px no se distinguía nada, y al ser negro sobre transparente desaparecía contra el fondo oscuro. Ahora se muestra la franja donde está el logotipo y se invierte en tema oscuro.

### Changed

- Las pantallas de error y de 404 son una tarjeta angosta y centrada, con aire, en vez de una franja de 1120 px pegada a la cabecera (`.estado-pagina`). Son un mensaje corto y un botón: estirarlas a todo el ancho era lo contrario de lo que necesita alguien que acaba de toparse con un error.
- El pie se acota a 640 px aparte del ancho del resto del sitio y baja de alto. En una pantalla ancha, el texto legal estirado a 1120 px se leía como un segundo bloque de contenido y no como una nota al pie.
- 10 pruebas nuevas: 4 puras sobre la ficha armada desde la base (que no inventa ceros, que convierte los `numeric` que Postgres entrega como texto y que respeta la zona horaria del cierre) y 6 contra Postgres sobre los caminos de `obtenerFicha` (con detalle guardado ni se consulta la API; sin detalle y con la API caída sale de la base; sin ticket, igual; lo que no está en ninguna parte sigue siendo 404; y si no hay nada guardado el error sí se propaga).

## [5.17.0] - 2026-12-27

### Added

- **Compra Ágil en "Mi lista de hoy"** (`lib/lista.ts`, `components/MiLista.tsx`, `app/mi-lista/page.tsx`). Es la mitad que faltaba del paso 6 de la Fase 7: la ingesta ya traía las compras ágiles a la base en 5.16.0, y ahora salen en la lista junto a las licitaciones, con su calce calculado igual y la fila diciendo de cuál se trata. Es lo que oferente.cl hace solo para Compra Ágil; acá están las dos.
- Filtro `tipo` en `GET /api/lista` (`todas`, `licitacion`, `compra-agil`), con su faceta contada y su selector en pantalla. Un valor inventado responde 422 con lo que se esperaba, igual que el resto de los parámetros.
- **Cada familia conserva lo suyo, y lo que no aplica viene en `null`.** El tope de gasto de una compra ágil va en `montoDisponible` y el estimado de una licitación en `montoEstimado`, nunca los dos en el mismo campo: llamarlos igual haría pasar un techo por una expectativa. Lo mismo con `cotizaciones` (las que esa compra ágil ya recibió, que es un hecho) frente a `oferentesEsperados` (cuántos suelen ofertar, que es una expectativa histórica), y con `llamado`, que una licitación no tiene porque va por etapas. En la fila se lee "Hasta" y no "Monto", y "Ya cotizaron 3" y no "Competencia esperada".
- `detallePendiente` en cada ítem: cuando todavía no tenemos el detalle de una compra, de ella solo conocemos lo que trae el listado —sin descripción y sin productos—, así que el calce mira solo el nombre. Al abrir el porqué se dice, en vez de dejar que un puntaje bajo parezca un juicio sobre la compra.
- Las dos consultas van por separado y no con un `union`: las tablas no tienen las mismas columnas, y juntarlas obligaría a rellenar media docena de `null` en SQL y a leer después qué era cada fila. Se juntan ya convertidas en `ItemLista`, una consulta tras otra, nunca con `Promise.all` (ver `db()` en `lib/db.ts`).
- 14 pruebas nuevas: 4 puras y 10 contra Postgres (las dos familias en la misma lista, el filtro por tipo con sus cuentas, O'Higgins de las dos API como una sola región, el tope de gasto en el calce, el rubro desde los productos solicitados, la compra sin detalle, los tres órdenes con las dos familias mezcladas y la exclusión por palabra).

### Fixed

- **Las dos API de Mercado Público no escriben igual el nombre de las regiones, y eso habría hecho mentir a la lista** (`lib/regiones.ts`, nuevo). La v1 entrega "Región del Libertador General Bernardo O'Higgins" con apóstrofo recto y la v2 la misma región con un acento agudo suelto. Comparadas como texto son dos regiones distintas: un proveedor de O'Higgins no habría visto ninguna de sus compras ágiles en el calce, y el selector del perfil habría mostrado la región dos veces, cada una con la mitad de la cuenta. Ahora se comparan por una clave que ignora tildes, puntuación y las palabras que no distinguen nada ("Región", "de", "del", "La"), con los 16 nombres oficiales y sus formas cortas. Se normaliza al comparar y no al ingerir: las tablas guardan lo que la fuente dijo, así que si mañana la fuente lo corrige no hay que reprocesar nada. 8 pruebas en `tests/regiones.test.ts`.
- El estado de una compra ágil se muestra como el de una licitación: la API v2 los entrega en minúsculas y con guion bajo (`proveedor_seleccionado`) y la v1 ya capitalizados ("Publicada"), así que sin esto las dos familias se veían distintas en la misma lista por una diferencia de formato, y la etiqueta verde de "se puede ofertar" solo se pintaba en una. Una prueba vigila que las dos listas de estados no se separen, porque `lib/lista.ts` no importa `lib/compraAgil.ts` para no arrastrar un módulo de servidor al navegador.

### Changed

- La parte de monto del calce dice cuando el número es un tope y no un estimado: "Hasta $5.000.000 (es el tope disponible, no un estimado), así que puede llegar a tu mínimo…, aunque lo adjudicado suele ser menos". **La comparación es la misma a propósito**: castigar al tope con un factor inventado sería el modelo opaco que este proyecto evita. Lo que cambia es lo que se afirma, no la aritmética. En `CompraParaCalce`, `montoEstimado` pasó a llamarse `monto`, con `montoEsTope` al lado.
- Los órdenes por monto y por competencia funcionan con las dos familias juntas, mirando lo que cada una publica: el estimado o el tope, y los oferentes esperados o las cotizaciones recibidas. La fila dice cuál de los dos está mostrando.
- El orden "conviene" de una compra ágil se apoya solo en el calce, igual que una licitación de un organismo sin historia. **No hay monto esperado ni competencia histórica para Compra Ágil**: esos agregados se indexan por código de organismo y la API v2 solo entrega el RUT, que es otro identificador. Usar el tope disponible como si fuera monto esperado habría inflado a toda la familia frente a las licitaciones, que ahí sí traen una mediana. Queda anotado en el plan.
- El selector de rubros del perfil suma las compras ágiles a su cuenta, para que un rubro con pocas licitaciones y muchas compras ágiles no parezca vacío. El rótulo sigue saliendo de `items`, porque Compra Ágil no entrega el nombre de la categoría.
- El título de una compra ágil no es un enlace: `/compra-agil/[codigo]` es el paso 8 de la Fase 6 y todavía no existe, así que enlazarla daría un 404. Prometer una página que no está es peor que no enlazar.

## [5.16.0] - 2026-12-27

### Added

- **Ingesta de Compra Ágil** (`lib/compraAgil.ts`, `lib/ingestaCompraAgil.ts`, `scripts/ingestaCompraAgil.ts`, migración `006_compras_agiles.sql`). Es la mitad que faltaba para el paso 6 de la Fase 7: la compra ágil abierta no se puede cruzar con el perfil si no está en nuestra base, porque la lista se arma con una consulta a Postgres y no llamando a la API en cada visita, que reventaría la cuota.
- Tablas `compras_agiles` y `compras_agiles_productos`, con su `tsvector` de búsqueda igual que `licitaciones` y el rubro indexado por los dos primeros dígitos del UNSPSC. Tabla propia y no una vista de `licitaciones`: acá hay cotizaciones y llamados, no ofertas ni adjudicación, el monto es un disponible y no un estimado, y el ciclo dura días y no meses.
- La corrida baja **el listado entero de abiertas en cada pasada** (unas 1.900 compras, 38 consultas a 50 por página) y además pide **el detalle con un tope por corrida**, que es de donde salen los `productos_solicitados` con su UNSPSC: valen el 45 % del calce y una compra ágil cierra en 2 a 5 días, así que alcanza a tener sus productos antes de cerrar. Decisión del dueño del repo.
- Cuota en columna propia (`consultas_api.usadas_compra_agil`), con tope diario propio **y** un techo para las dos ingestas juntas. Es el mismo ticket, pero no sabemos si las dos API comparten las 10.000 diarias: la guía no lo dice y la respuesta no trae cabeceras de cuota. El techo es prudencia, no certeza.
- El workflow `Ingesta` suma un job `compra-agil` que corre después del de licitaciones. Va aparte y no como un paso más: son dos API distintas y un fallo de una no tiene por qué dejar en rojo a la otra.
- 14 pruebas nuevas en `tests/compra-agil.test.ts` y 10 contra Postgres en `tests/db.test.ts`: el ticket viaja en la cabecera y nunca en la URL, el tamaño de página se acota antes de salir, `cambio_desde` y `ttl_cambio_ms` no se mandan juntos, una respuesta `success: "NOK"` con 200 no se toma por buena, el presupuesto corta el listado y lo dice, un cambio de estado obliga a volver a pedir el detalle, la que desaparece del listado se marca para refrescar, un 429 corta al primer error y el contador de Compra Ágil no toca el de licitaciones. Quedan 102 pruebas.

### Fixed

- **Las fechas de Compra Ágil se leen en UTC, no en hora de Chile.** La API v1 manda las suyas sin zona en hora de Chile y `fechaMercadoPublico()` las corrige; la v2 las manda en UTC, con `Z` o sin ella, así que aplicarle la misma función habría corrido todos los cierres tres horas y un cierre de mañana a las 09:00 habría aparecido como hoy a las 06:00. Se comprobó con `ttl_cambio_ms`, que el servidor calcula contra su propio reloj: a las 20:16 UTC (17:16 en Chile), con la compra más nueva marcada a las 16:45, pedir las 3 últimas horas devolvió 0 y pedir las 6 la devolvió. Hay una prueba que fija la diferencia entre las dos API para que nadie la "arregle" copiando la otra.

## [5.15.2] - 2026-12-27

### Changed

- El contrato de la API de Compra Ágil (`api2.mercadopublico.cl/v2/compra-agil`) queda verificado en vivo, con 14 consultas, y el `PLAN.md` dice ahora lo que responde y no lo que promete la guía. **El ticket del `.env` sirve para api2**: el que se probó el 2026-12-21 estaba revocado y daba 401. Correcciones a la guía: `tamano_pagina` tiene un mínimo de 10 que no estaba documentado, `total_resultados` se topa en 10.000, `oc_emitida` no es un estado válido (400) y `proveedor_seleccionado` devuelve 0, `id_orden_compra` va en la raíz del detalle y no anidado, y el detalle trae `documentos[]`, `motivos` y `flags`, que la guía no menciona. La sincronización incremental con `cambio_desde` funciona y sale barata: 515 cambios en 24 horas, unas 11 consultas al día.
- **El paso 7 de la Fase 6 queda bloqueado por la fuente, no por nosotros.** Las cotizaciones perdedoras solo podrían salir de `proveedores_cotizando[]`, y ese arreglo llega vacío en tres compras ágiles cerradas que declaran 4, 11 y 11 ofertas recibidas. El ticket funciona; el dato no está expuesto. Lo que el ticket sí desbloquea es el paso 6 de la Fase 7, la compra ágil abierta en la misma lista, que ya no depende de ese paso.

## [5.15.1] - 2026-12-27

### Fixed

- `package.json` vuelve a decir la versión que dice el changelog. Se había quedado en 5.12.0 mientras las entradas iban en 5.15.0, porque los últimos cambios no la tocaron. No rompía nada —la etiqueta la saca CI del `CHANGELOG.md`, no de acá— pero cualquiera que mire el paquete para saber en qué versión va se lleva una respuesta vieja.

## [5.15.0] - 2026-12-27

### Added

- Exportar e importar el perfil como archivo `.json` (Fase 7, paso 5). El archivo sí lleva el RUT y las marcas, al revés que el enlace para compartir: es la copia completa para llevarse a otro equipo y la única forma de mover el RUT, porque en el enlace no viaja. Se arma en el navegador y no pasa por ningún servidor.
- Antes de importar, la pantalla muestra qué tienes ahora y qué trae el archivo, en una frase cada uno, y no toca nada hasta que lo confirmes. Cancelar deja todo como estaba. El foco se va al panel de confirmación, para que con lector de pantalla la pregunta que decide si se pisa el perfil no se quede sin leer.
- Un archivo que no es nuestro se rechaza diciendo qué le falta, en vez de importarse como un perfil vacío encima del tuyo: se exige el sobre (`formato` y `version`), se rechaza el que venga de una versión más nueva de la que el sitio sabe leer, y se mira el tamaño antes de leerlo. El contenido del archivo se limpia como cualquier dato de afuera: un RUT mal escrito se descarta con aviso y las marcas que no se entienden se cuentan y se dicen.
- 7 pruebas nuevas en `tests/perfil.test.ts`: el archivo va y vuelve igual con RUT y marcas dentro, seis clases de archivo ajeno se rechazan **sin perfil que importar** (que es la invariante que protege al perfil guardado), la versión del futuro se rechaza y la vieja se lee, el archivo enorme se corta antes de parsearlo, el perfil vacío no se importa pero el que solo trae marcas sí, y el resumen dice lo que hay. Quedan 78 pruebas.

## [5.14.0] - 2026-12-27

### Added

- `GET /api/lista` (Fase 7, paso 3): la consulta que cruza el perfil local con las compras abiertas y devuelve los ítems con su calce, las facetas contadas y el historial del proveedor. Es la réplica sin cuenta de `GET /api/v1/company/opportunities` de oferente.cl. Filtros: las palabras y los rubros del perfil, texto libre, cierre (hoy, mañana o esta semana), estado, calce mínimo y paginación con tope de 200 por página. Órdenes: calce, conviene, cierre, monto y competencia. Un valor que no existe —`orden=precio`— responde **422 diciendo qué parámetro es y qué se esperaba**, no un 500 ni un silencio; un nombre de parámetro que no conocemos se ignora, porque una URL compartida arrastra `utm_source` y eso no es culpa de nadie.
- `/mi-lista` (Fase 7, paso 4): la pantalla. El perfil se guarda al salir de cada campo, sin botón de guardar, y la lista se vuelve a pedir sola. Cada compra muestra su calce de 0 a 100 y se puede abrir para ver qué sumó y qué restó, parte por parte y con su porqué en palabras. Las cinco marcas de oferente (siguiendo, descartada, ofertada, ganada, perdida) y una nota por compra viven en el navegador: al servidor no se le mandan. La página explica abajo cómo se calcula el calce, qué es exactamente "las que más convienen" y qué se guarda y qué no.
- `lib/lista.ts`: la consulta, las facetas y las reglas de texto que detectan exigencias (visita a terreno, muestras, experiencia previa) en el nombre y la descripción. Los patrones son conservadores a propósito: preferimos no descontar a descontar por una palabra suelta. El monto esperado y la competencia esperada salen de lo que ese organismo adjudicó en esos productos y, como en `/producto`, no se publican con menos de 5 ofertas detrás.
- `tests/lista.test.ts` (10 pruebas) y 9 pruebas nuevas contra Postgres en `tests/db.test.ts`: cada parte del perfil suma lo suyo y el calce perfecto llega a 100, cada filtro reduce el conjunto, el orden es el pedido, la paginación respeta su tope, una palabra de exclusión saca la compra y lo dice, el monto esperado no se publica sin respaldo, y el texto con sintaxis rara no rompe la consulta. Quedan 90 pruebas en total.

### Changed

- **El RUT ya no viaja en ninguna URL.** El plan decía recortarlo en un middleware antes de registrarlo, y no alcanza: la plataforma anota la ruta completa con su cadena de consulta antes de que corra código nuestro. Ahora va en la cabecera `X-Rut-Proveedor`, y `aEnlace()` tampoco lo incluye, así que el enlace para compartir dice qué vendes y no quién eres. Un `rut` escrito a mano en la URL se ignora y se avisa. Para llevarse el RUT a otro equipo quedará la exportación a JSON del paso 5.
- "Mi lista" entra en la navegación del sitio y en el sitemap.

### Fixed

- La lista no dice "suele adjudicar $0" cuando la suma de lo adjudicado da cero: eso no significa que el organismo adjudicara cero pesos, significa que no lo sabemos, y entonces se calla y explica por qué. Lo mismo con el historial de un RUT que no aparece en los meses cargados, que antes se habría mostrado como "ofertaste 0 y ganaste 0".
- Vuelve la entrada 5.12.3, que se perdió al resolver el conflicto de `CHANGELOG.md` cuando se mezcló `main` en la rama de 5.13.0. El arreglo de las órdenes de compra está en `main` desde entonces, pero se había quedado sin registro.

## [5.13.0] - 2026-12-27

### Added

- `lib/perfil.ts`: el perfil local del proveedor (Fase 7, paso 1), la pieza que reemplaza la cuenta de usuario de oferente.cl. Vive en `localStorage` bajo `me.perfil.v1` y lleva palabras de lo que vende (tope 20), palabras que excluyen, rubros, región, regiones de despacho, monto mínimo, RUT opcional y marcas por compra con los cinco estados de oferente. El RUT se valida con su dígito verificador y, si está mal escrito, se descarta con aviso en vez de viajar a la consulta. Un perfil roto, de otra versión o manipulado a mano cae al perfil vacío y nunca lanza. Se puede llevar en la URL para compartirlo o guardarlo como favorito, y en esa codificación **las marcas quedan fuera a propósito**, porque son notas privadas sobre en qué se está ofertando. Funciona igual con el navegador que no deja usar `localStorage`.
- `lib/calce.ts`: el calce entre una compra y el perfil (Fase 7, paso 2), con sus partes y sus porqués, puro y sin base de datos. Pesos sobre 100: producto 45, rubro 20, territorio 20, monto 15; las exigencias (visita a terreno, muestras, experiencia, anexos que faltan) solo descuentan, con tope de 25 puntos. Una palabra calza como palabra y no como trozo de otra, así que "maniobra" no cuenta como "obra", y la comparación ignora tildes igual que la configuración `es_sin_tildes` del buscador. Una palabra de `excluir` saca la compra y dice cuál fue. Incluye `conviene()`, el único orden que mezcla señales, declarado como calce × monto esperado ÷ oferentes esperados.
- `tests/perfil.test.ts` y `tests/calce.test.ts`: 23 pruebas nuevas, con los casos que el plan exigía (perfil inválido, ida y vuelta del enlace, tope de 20 palabras, el que da 0 y el que queda excluido) más los bordes del RUT y el tope del descuento.

### Changed

- `PLAN.md`: los pasos 1 y 2 de la Fase 7 quedan marcados como hechos, con lo que se decidió al escribirlos.
- `PLAN.md`, puesta en marcha: dos correcciones que salieron de operar de verdad. La conexión directa de Supabase **no sirve** para GitHub Actions, porque resuelve solo a IPv6 y los runners son IPv4; el secreto va con el pooler en modo sesión. Y queda anotado junto a la variable de Vercel que el pooler de transacciones cuelga las consultas que comparten conexión, que es lo que arregló 5.12.2.

## [5.12.3] - 2026-12-27

### Fixed

- Las órdenes de compra no entraban nunca: `agregados_ordenes` y `dias_ordenes` llevaban nueve meses de carga histórica en cero. `resolverColumnas` fallaba por una sola columna, la del organismo, y como el flujo captura el error por mes y sigue, la corrida terminaba "bien" sin cargar nada. En el encabezado real del CSV (79 columnas, leído en CI) esa columna se llama `CodigoOrganismoPublico`, que además es el nivel correcto: el organismo comprador, no la unidad de compra que va dentro. Con eso, Compra Ágil y los precios pagados de la Fase 6 quedan desbloqueados.
- El error de columnas de ambos CSV (licitaciones y órdenes) nombra ahora el encabezado recibido. Sin eso, cada columna que ChileCompra renombre obliga a una corrida de CI a ciegas para averiguar cómo se llama ahora, que es exactamente lo que costó encontrar esta.

### Changed

- `lib/agregadosOrdenes.ts`: queda escrito qué columnas están verificadas contra un encabezado real y cuál no (el formato de las dos fechas).

## [5.12.2] - 2026-12-27

### Fixed

- La portada, el buscador con filtros y las páginas de organismo, de rubro y de producto se colgaban en producción sin responder nunca ni dar error: el pooler de transacciones de Supabase (puerto 6543, el que usa Vercel) atiende tantas consultas simultáneas como conexiones tenga el pool y deja esperando para siempre a toda consulta que deba compartir conexión con otra en vuelo. Esas páginas lanzaban cinco consultas a la vez contra un pool de tres; la ficha de licitación, con una o dos, era la única que funcionaba. Ahora las consultas van una tras otra en los siete puntos que usaban `Promise.all` (`lib/busqueda.ts`, `lib/directorio.ts`, `app/page.tsx`, `app/organismo/[codigo]/page.tsx`, `app/rubro/[codigo]/page.tsx` y `app/sitemap.ts`), con el porqué documentado en `db()`.
- El mismo cuelgue detenía el build en "Collecting page data", porque el prerenderizado de `/sitemap.xml` consulta la base.

### Changed

- `lib/db.ts`: `db()` documenta la regla de no usar `Promise.all` sobre esa conexión, con la medición que la respalda.

## [5.12.1] - 2026-12-27

### Changed

- `PLAN.md`: nueva Fase 7, "Mi lista de hoy", la réplica sin cuenta de `oferente.cl/oportunidades`. Su contrato quedó verificado desde `https://api.oferente.cl/openapi.json` (OpenAPI 3.1): endpoints, nombres exactos de los campos de la lista y de la ficha, los 18 filtros, los cinco órdenes y la paginación. Queda escrito el diseño del perfil local en `localStorage` (sin registro, con exportar e importar y enlace permanente), el calce auditable con sus partes y porqués, la definición explícita del orden "conviene", el mapa de qué dato sale de nuestra base y qué no, y seis pasos con su verificación.
- `PLAN.md`, próximo paso: el orden pasa a ser Fase 6 → Fase 7, y se deja anotado que el bloqueo único sigue siendo `DATABASE_URL` de Supabase.

## [5.12.0] - 2026-12-22

### Added

- `GET /api/panel/[codigo]` y la extensión muestran el precio ofertado en licitaciones de cada producto de la licitación (`precios`, hasta 5 productos). Por producto sale un solo grupo (mes x organismo), con mediana, cuartiles, ofertas (n) y proveedores: el más reciente del mismo organismo con al menos 5 ofertas y, si no hay, el más reciente de otro organismo (`mismoOrganismo` lo marca y la extensión lo dice). No se suman medianas. Si no hay base o falla la lectura, el panel sale igual sin precios.
- `preciosDePanel` en `lib/panel.ts` y prueba con Postgres real (prefiere el mismo organismo, oculta grupos con menos de 5 ofertas, ignora códigos que no son UNSPSC).

### Changed

- `PLAN.md`: paso 6 de la Fase 6 con precios de licitaciones; quedan sin verificar la carga en Chrome/Brave y los precios de Compra Ágil.

## [5.11.0] - 2026-12-22

### Added

- `/producto/[unspsc]` ("cuánto se paga por X"): precio unitario ofertado en licitaciones, por organismo y mes, desde `agregados_licitaciones`. Cada fila muestra mediana, cuartiles, ofertas (n) y proveedores; nunca se publica un grupo con menos de 5 ofertas y no se suman medianas entre grupos. Entra al `sitemap.xml` y responde 404 si el producto no tiene datos publicables.
- `lib/producto.ts` y pruebas (con Postgres real: 7 ofertas se publican, 3 no, y el sitemap solo lista el primero).

### Changed

- `PLAN.md`: paso 8 de la Fase 6 hecho en parte: falta `/compra-agil` y `/compra-agil/[codigo]` (necesitan el paso 7, con ticket) y sumar las órdenes de compra de Compra Ágil cuando se mezcle el paso 4.

## [5.6.0] - 2026-12-22

### Added

- `db/migraciones/003_agregados_licitaciones.sql`: tablas `agregados_licitaciones` (por `CodigoProductoONU` x organismo x mes: ofertas, proveedores, licitaciones, mediana y cuartiles del precio unitario, cuántos precios son aproximados, presupuesto y adjudicado) y `win_rate_proveedores` (por `RutProveedor` y mes). Solo agregados, nunca filas crudas.
- `lib/agregadosLicitaciones.ts`: `agregarMes` recorre la tabla del lector una sola vez, `guardarMes` reemplaza el mes en una transacción (reprocesar no duplica), `procesarMes` guarda y recién entonces anota el mes en `archivos_procesados`, y `agregadosDeProducto` / `winRateDeProveedor` leen. Los precios en notación científica entran pero se cuentan aparte.
- Pruebas: cuartiles y agregados cuadrados a mano, y en base real que reprocesar un mes no duplica y que la base no crece con las filas leídas.

### Changed

- `PLAN.md`: paso 3 de la Fase 6 hecho, con lo que quedó sin verificar.

## [5.5.0] - 2026-12-21

### Added

- `db/migraciones/002_archivos_procesados.sql`: tabla `archivos_procesados`, que anota qué archivo mensual de Datos Abiertos ya se recorrió. La clave es (`fuente`, `anio`, `mes`) y no un `periodo` de texto, porque la carga histórica recorre los meses hacia atrás y `"2026-1"` no se ordena bien como texto. Guarda el `ETag`, las filas del CSV y los registros distintos.
- `lib/archivos.ts`: `obtenerArchivo`, `registrarArchivo`, `mesesProcesados`, `revisarMes`, `debeProcesar` y `normalizarEtag`. La regla es saltarse el mes cuyo `ETag` no cambió, con dos decisiones deliberadas: los `ETag` se normalizan antes de comparar (el mismo archivo llega como `"abc"` o `W/"abc"` según el proxy, y eso no es un cambio), y ante la duda se procesa (sin registro previo o sin `ETag` con qué comparar), porque saltarse un mes por error deja un hueco silencioso en los agregados mientras que procesarlo de más solo cuesta CPU.
- La fila se escribe al terminar el mes: si la corrida se cae a la mitad no queda registro y el mes se reprocesa entero.
- Pruebas: 3 contra Postgres real (el mismo mes se actualiza y no se duplica, el mismo `ETag` salta el mes, las fuentes no se pisan, los meses salen del más nuevo al más viejo y la base rechaza una fuente inventada y el mes 13) y 2 sin base para `normalizarEtag` y `debeProcesar`.

## [5.3.0] - 2026-12-21

### Added

- `lib/datosAbiertos.ts`: lector en streaming de los archivos masivos de Datos Abiertos de ChileCompra. Descomprime el ZIP al vuelo con `zlib`, convierte de Latin-1 a UTF-8 y trae un parser de CSV incremental que respeta las comillas, los `;` dentro de un campo y los saltos de línea dentro de un campo. No escribe nada en disco y no carga el archivo en memoria: un mes de licitaciones son 19 MB de memoria y un mes de órdenes de compra, 34 MB. Sin dependencias nuevas.
- `lib/datosAbiertos.ts`: `urlMensual`, `descargarMes` (que entrega el `ETag` para saltarse los meses que no cambiaron), `abrirTabla`, `indiceColumnas`, `campo`, `numeroCampo`, `siNo` y `esAproximado`.
- `tests/datos-abiertos.test.ts`: 19 pruebas. Entre ellas, que leer los mismos bytes en trozos de 1, 2, 3, 7, 13 y 64 bytes da el mismo resultado, que es lo que demuestra que el parser es incremental de verdad.
- `PLAN.md`: lo medido contra los archivos reales. Enero de licitaciones son 118.536 filas en 3,4 s; diciembre de órdenes de compra, 304.009 filas en 8,2 s, con cero filas desalineadas en ambos. De las 104.386 órdenes de diciembre, **44.868 son Compra Ágil**, todas con código de producto y precio neto.

### Fixed

- `PLAN.md`: el histórico deja de parecer caro. Con estas velocidades son minutos de CPU, no meses.

### Changed

- `PLAN.md`: el paso 1 de la Fase 6 queda marcado como hecho, con su evidencia; el contrato de los archivos suma los formatos numéricos, la velocidad medida y cuánto rinde el filtro de Compra Ágil.
- `PLAN.md`: nueva regla de diseño. Los montos en notación científica (`1,07e+08`) son la fuente redondeando a dos o tres cifras significativas, así que los agregados tienen que declarar cuántos de sus datos son aproximados: el 2,0 % de los precios unitarios y cerca de un tercio de los montos estimados.

## [5.2.3] - 2026-12-21

### Added

- `PLAN.md`: contrato verificado de los archivos masivos de Datos Abiertos de ChileCompra (`lic-da` y `oc-da` en `transparenciachc.blob.core.windows.net`): URL por mes, un CSV por ZIP separado por `;` y codificado en Latin-1, tamaños reales (233 MB de licitaciones y ~735 MB de órdenes de compra al mes, descomprimidos), regeneración diaria del mes en curso y que el servidor ignora las peticiones `Range`.
- `PLAN.md`: las columnas que importan de los dos CSV. El de licitaciones trae una fila por línea y por oferta, con `MontoUnitarioOferta`, `RutProveedor` y `Oferta seleccionada`, o sea **las ofertas perdedoras con su precio**. El de órdenes de compra trae la bandera `EsCompraAgil` con `codigoProductoONU` y `precioNeto`.
- `PLAN.md`: regla de diseño para el volumen (unos 12 GB de CSV al año contra 500 MB del plan gratis de Supabase): la ingesta corre en el runner de Actions, guarda agregados y descarta las filas crudas; cada archivo se anota con su `ETag` para no reprocesarlo.

### Changed

- `PLAN.md`: la Fase 6 se reordena. El histórico deja de depender de la API y por lo tanto del ticket: **los pasos 1 a 6 no lo necesitan** y el ticket aparece recién en el paso 7, solo para las cotizaciones perdedoras de Compra Ágil.
- `PLAN.md`: el bloqueo principal deja de ser el ticket y pasa a ser conectar Supabase. El ticket sigue haciendo falta para lo que está abierto hoy, no para el histórico.
- `PLAN.md`: en la tabla de fuentes del panel, "a qué precio se gana" y "cuánto se pagó por cada producto" pasan a resolverse sin ticket, y "cómo paga el organismo" pasa de no tener fuente a tener una aproximación con `FormaPago` y los días entre envío y aceptación de la orden de compra.
- `PLAN.md`: el paso 1 de la Fase 3 remite al contrato ya verificado en la Fase 6.
- `PLAN.md`: nuevo riesgo registrado, el volumen de los archivos masivos.

## [5.2.2] - 2026-12-21

### Changed

- `PLAN.md`: la Fase 6 pasa a ser el panel dentro de Mercado Público para **licitaciones y Compra Ágil**, no solo Compra Ágil. El panel de licitaciones queda primero porque esos datos ya están en la base y sus tres pasos no necesitan ticket nuevo.
- `PLAN.md`: "Próximo paso" distingue lo que se puede hacer solo con Supabase conectado de lo que espera el ticket.
- `PLAN.md`: en la tabla de competencia, la debilidad de oferente.cl queda verificada en su código: su patrón de detección exige `-COT` y por eso no muestra nada en una licitación.

### Added

- `PLAN.md`: arquitectura de la extensión de oferente.cl leída de la copia instalada (versión 1.1.2): permisos reales (`alarms`, `notifications`, `storage`, sin `tabs` ni `cookies`), `host_permissions` solo sobre su propio dominio, autenticación por cookie de sesión del sitio en vez de token en la extensión, endpoints, patrón de detección y ritmo de las alarmas. Se documenta la arquitectura y los permisos; no se copia su código.
- `PLAN.md`: tres hallazgos que solo se ven en el código: que no cubre licitaciones, que sí lee la cookie `access_token_ccr` del portal aunque la ficha de la tienda lo niegue (decodifica el JWT y solo usa la hora de vencimiento, que es lo que declara su política de privacidad), y que el llenado del formulario es automático y abre pestañas en segundo plano.

## [5.2.1] - 2026-12-21

### Added

- `PLAN.md`: Fase 6, el panel de Compra Ágil dentro de Mercado Público. Incluye el análisis de oferente.cl (extensión publicada el 2026-12-15), de dónde sale cada dato de su panel según el contrato de la API v2, el cálculo de cuota que muestra que el histórico no se puede bajar entero, los dos atajos (órdenes de compra de Datos Abiertos y relleno dirigido con `q`), los ocho pasos con su verificación y lo que se deja fuera a propósito: llenar formularios en el portal.
- `PLAN.md`: oferente.cl entra a la tabla de competencia.

### Changed

- `PLAN.md`: estado al día (5.2.0 mezclado en el PR #6) y "Próximo paso" reescrito, con la Fase 6 antes que la Fase 2.

## [5.2.0] - 2026-12-21

### Added

- Directorio de organismos compradores: `/organismo` lista los que publican en Mercado Público y `/organismo/[codigo]` muestra su resumen (abiertas, total, monto estimado acumulado, última publicación) con sus licitaciones abiertas y las últimas publicadas.
- Directorio de rubros: `/rubro` lista los segmentos UNSPSC con licitaciones y `/rubro/[codigo]` muestra qué incluye el rubro y sus licitaciones.
- Buscador: filtro por organismo comprador y por fecha de cierre ("cierra hasta", contando el día completo en hora de Chile).
- Enlaces entre páginas: la ficha de una licitación lleva al organismo y al rubro de cada producto; la cabecera lleva a los dos directorios.
- Las páginas de organismo y de rubro entran al `sitemap.xml`.

### Changed

- La lista de resultados pasa a `components/ListaLicitaciones.tsx`, compartida por el buscador y las páginas de directorio.

### Security

- `.gitleaks.toml`: excepción acotada a los dos commits del sitio estático donde quedó el ticket de Mercado Público (`4810d29` y `7e0a983`). El ticket está revocado (la API responde "Ticket no válido"), el historial no se reescribe y gitleaks sigue revisando todo lo demás.

## [5.1.0] - 2026-11-17

### Added

- Nueva plataforma en Next.js 16 + React 19 + TypeScript que reemplaza el sitio estático.
- Buscador gratis y sin registro: palabra clave (español, sin distinguir tildes), región, rubro (segmento UNSPSC), monto mínimo, estado y orden. Un código exacto lleva directo a su ficha.
- Ficha indexable por licitación (`/licitacion/[codigo]`): organismo, fechas clave en hora de Chile, monto con neto e IVA referenciales, productos, adjudicación, cronómetro y alerta de cierre `.ics`.
- Base Postgres (`db/migraciones/001_inicial.sql`) e ingesta horaria (`lib/ingesta.ts`, `.github/workflows/ingesta.yml`) con presupuesto por corrida, tope diario y registro de consultas para no pasar las 10.000 del ticket.
- `sitemap.xml` con las fichas y `robots.txt` generados por la app.
- Selector de tema Sistema / Claro / Oscuro.
- CI (`.github/workflows/ci.yml`): tipos, pruebas con Postgres real y build.

### Changed

- `acerca-de` y `privacidad` pasan a rutas de Next.js; las URLs `.html` antiguas redirigen. La política de privacidad ya no menciona EmailJS.
- Las fechas de la API se interpretan en hora de Chile también en el servidor (antes dependían de la zona del navegador).

### Removed

- Sitio estático (`index.html`, `assets/`, jQuery, Bootstrap, exportación XLSX), `api/licitaciones.js` y `dev-server.js`. Quedan en el historial de git.

## [5.0.3] - 2026-11-17

### Fixed

- La Fase 0 (5.0.2) se había mezclado en la rama del plan y no en `main`: se integra ahora con el commit de AdSense (`6208e01`).
- El listado inicial de licitaciones activas también inserta los datos como texto (XSS) y calcula bien el IVA.
- `api/licitaciones.js` guarda en la CDN de Vercel las respuestas correctas (5 min el detalle, 15 min los listados), para que las visitas a la home no agoten la cuota diaria de 10.000 consultas del ticket.

## [5.0.2] - 2026-11-17

### Added

- Alertas de cierre como evento de calendario (`.ics`) con recordatorios de 1, 24, 48 y 72 horas, que funcionan aunque se cierre la pestaña.
- `AGENTS.md`, `CLAUDE.md` y `.github/` (Dependabot y workflows de changelog, etiqueta, zizmor y gitleaks).

### Changed

- "Avisar Resultado" pasa a "Resultado de Adjudicación": muestra en pantalla todos los ítems adjudicados en vez de enviarlos por correo.
- `.gitignore` según la plantilla común, más `.vercel/`.

### Fixed

- Cálculo de IVA: el neto ahora es `total / 1,19` (antes `total - total × 0,19`).
- El enlace "Ver en Mercado Público" usa HTTPS y codifica el código ingresado.

### Removed

- Bloqueo del clic derecho.
- EmailJS y los campos de correo y WhatsApp de las alertas.

### Security

- Se elimina EmailJS del navegador: su clave pública permitía usar la cuenta para enviar correos a cualquier dirección.
- Los datos de la API se insertan como texto y no como HTML, para evitar XSS.

## [5.0.1] - 2026-11-17

### Added

- `PLAN.md`: análisis de la competencia (6 plataformas de licitaciones), diagnóstico del sitio actual y hoja de ruta por fases para convertir Mercado Eficiente en una plataforma gratuita.
- `CHANGELOG.md`.

[5.26.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.26.0...v5.26.1
[5.26.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.25.3...v5.26.0
[5.25.3]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.25.2...v5.25.3
[5.25.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.25.1...v5.25.2
[5.25.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.25.0...v5.25.1
[5.25.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.24.1...v5.25.0
[5.24.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.24.0...v5.24.1
[5.24.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.23.0...v5.24.0
[5.23.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.22.0...v5.23.0
[5.22.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.21.0...v5.22.0
[5.21.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.20.0...v5.21.0
[5.20.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.19.0...v5.20.0
[5.19.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.18.1...v5.19.0
[5.18.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.18.0...v5.18.1
[5.18.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.17.2...v5.18.0
[5.17.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.17.1...v5.17.2
[5.17.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.17.0...v5.17.1
[5.17.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.16.0...v5.17.0
[5.16.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.15.2...v5.16.0
[5.15.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.15.1...v5.15.2
[5.15.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.15.0...v5.15.1
[5.15.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.14.0...v5.15.0
[5.14.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.13.0...v5.14.0
[5.13.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.12.3...v5.13.0
[5.12.3]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.12.2...v5.12.3
[5.12.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.12.1...v5.12.2
[5.12.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.12.0...v5.12.1
[5.12.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.11.0...v5.12.0
[5.11.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.10.0...v5.11.0
[5.6.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.5.0...v5.6.0
[5.5.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.4.0...v5.5.0
[5.3.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.2.3...v5.3.0
[5.9.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.8.0...v5.9.0
[5.2.3]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.2.2...v5.2.3
[5.2.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.2.1...v5.2.2
[5.2.1]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.2.0...v5.2.1
[5.2.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.1.0...v5.2.0
[5.1.0]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.0.3...v5.1.0
[5.0.3]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.0.2...v5.0.3
[5.0.2]: https://github.com/dannlebeau/mercadoeficiente/compare/v5.0.1...v5.0.2
[5.0.1]: https://github.com/dannlebeau/mercadoeficiente/releases/tag/v5.0.1
