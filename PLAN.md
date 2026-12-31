# PLAN — Mercado Eficiente como plataforma gratuita de licitaciones

Objetivo: que Mercado Eficiente sea **la** plataforma de acceso gratuito a licitaciones y compras públicas de Chile, cubriendo lo que hoy la competencia cobra. Sustento: anuncios (AdSense) sobre tráfico orgánico, sin muros de pago.

Estado (2026-12-21):
- **Fase 0** hecha (5.0.2) y en `main` desde 5.0.3 (PR #3, mezclado el 2026-12-22). Pendiente manual: rotar el ticket y borrar EmailJS (paso 6).
- **Fase 6 empezada:** el lector de Datos Abiertos (`lib/datosAbiertos.ts`) está hecho y verificado contra los archivos reales en 5.3.0, y el registro de meses procesados (`lib/archivos.ts` + `archivos_procesados`) en 5.5.0. El paso 3, los agregados de licitaciones, está en 5.6.0; el paso 4, las órdenes de compra de Compra Ágil, en 5.8.0; sigue el paso 5.
- **Fase 1** en `main` desde 5.1.0 (PR #4) y 5.2.0 (PR #6, mezclado el 2026-12-22): pasos 1-5 y 7 hechos y probados en CI, con el directorio `/organismo` y `/rubro` y los filtros por organismo y fecha de cierre. Falta conectar Supabase (ver "Puesta en marcha" en la Fase 1) y Compra Ágil (paso 6).
- **El ticket filtrado está revocado (verificado el 2026-12-21).** El ticket que está en el `.env` local es el mismo que quedó en el historial público y ya no sirve: `licitaciones.json` responde `{"Codigo":203,"Mensaje":"Ticket no válido."}` y `api2.mercadopublico.cl` responde 401. Por eso `gitleaks` pasa a tener una excepción acotada a esos dos commits (`.gitleaks.toml`), en vez de reescribir el historial.
- **Bloqueo principal: ya no es el ticket, es Supabase.** El ticket sigue haciendo falta para la ingesta en vivo de lo que está abierto (es la única fuente que entrega una licitación el mismo día que se publica), y hay que pedirlo en https://www.chilecompra.cl/api/ ("Pide tu ticket", con Clave Única) y guardarlo en los secretos de Vercel y de GitHub. Pero **el histórico completo, con ofertas y precios, está en Datos Abiertos y no necesita ticket** (ver Fase 6), así que lo que de verdad frena todo es que no hay base de datos conectada.
- Los PR los mezcla el dueño del repo; el agente nunca los mezcla.

Cada fase se hace en su propia rama + PR.

---

## 1. Competencia (análisis del 2026-11-17, solo páginas públicas; oferente.cl revisado el 2026-12-21)

| Sitio | Gratis | Pago | Fuerte en | Débil en |
|---|---|---|---|---|
| ganalafacil.cl | Sí: 1 usuario, correo diario, WhatsApp mar/jue | 0,3 UF/mes + IVA | Alertas WhatsApp, precio | Sin IA ni análisis |
| licitacionesdechile.cl | Sí: búsqueda normal, sin alertas | $29.990/mes ($24.990 anual) | IA semántica, chat con documentos, app iOS, revisa cada 10 min | Sin Android ni WhatsApp |
| todolicitaciones.cl | Sí: buscador, sin alertas | $20.000/mes | Adjudicados, historial de precios, Plan Anual de Compras | Solo correo, sin términos publicados |
| ialicitaciones.com | No (prueba 7-14 días) | 29/99/299 €/mes | IA: memorias técnicas, % de baja estimado | Plataforma española, cobra en EUR |
| licitamos.cl | No | UF 1,5 / 2,5 / 5,5 + IVA | Gestión de equipo: etapas, bóveda, calendario .ics, win rate | Sin IA, sin plan gratis |
| senegocia.com | — | A cotizar | Licitaciones **privadas** del lado comprador | No compite: no busca licitaciones públicas |
| oferente.cl | Sí, todo (pide cuenta: correo + RUT) | Hoy nada; avisa si cambia | Panel dentro de Mercado Público: a qué precio se gana cada Compra Ágil | **No cubre licitaciones**, solo Compra Ágil; pide cuenta; 11 usuarios (ficha del 2026-12-15) |

**Conclusiones**
- Todos usan la misma fuente: datos públicos de Mercado Público. La ventaja de ellos es el procesamiento, no el dato.
- Lo que cobran: **alertas**, **análisis de adjudicaciones y precios**, **IA**, **gestión/seguimiento**.
- Nadie junta alertas multicanal + análisis de precios + IA. Y nadie es gratis completo.
- Oportunidad SEO: una página indexable por licitación, organismo y rubro atrae tráfico orgánico, que es lo que paga los anuncios.
- Fuera de alcance: licitaciones privadas (Senegocia) y redacción de propuestas con IA a escala (costo alto por usuario).

Limitación: el análisis salió de resúmenes de WebFetch; precios y funciones pueden haber cambiado. Verificar antes de citarlos públicamente.

## 2. Estado actual del repo (diagnóstico)

Sitio estático (HTML + Bootstrap 4 + jQuery) y un proxy en Vercel (`api/licitaciones.js`) que solo busca **por código exacto**.

Problemas encontrados:
1. **Seguridad — EmailJS como relay abierto:** la public key, el servicio y la plantilla están en `assets/js/main.js` y `to_email` lo elige el navegador. Cualquiera puede mandar correos a cualquier dirección usando tu cuenta (spam, bloqueo de la cuenta).
2. **Seguridad — XSS:** `mostrarOfertas` inserta `oferta.Nombre` con `insertAdjacentHTML` sin escapar.
3. **Bug — IVA mal calculado:** usa `neto = total - total*0,19`; lo correcto es `neto = total / 1,19`, `iva = total - neto`.
4. **Alertas falsas:** las de cierre usan `setTimeout`; solo funcionan con la pestaña abierta.
5. Sin búsqueda por palabra, región, rubro ni estado: hay que saber el código.
6. Sin selector de tema Sistema/Claro/Oscuro (convención común).
7. Bloqueo de clic derecho **total**: no protege nada y molesta (rompe "abrir en otra pestaña", copiar el enlace y pegar en los campos). Repuesto en 5.4.0, pero acotado: ver la Fase 0, paso 5.
8. Falta la base del repo: `CHANGELOG.md`, `AGENTS.md`/`CLAUDE.md`, `.github/` (changelog, tag, zizmor, gitleaks, Dependabot).

## 3. Arquitectura propuesta

| Pieza | Elección | Por qué |
|---|---|---|
| Front | **Next.js (React) + TypeScript** en Vercel | Lo pediste en React; Next.js renderiza en servidor, así Google indexa cada licitación (SEO = tráfico = anuncios). Ya estás en Vercel. |
| Datos | **Supabase (Postgres)** | Ya lo usas en Mappin. Búsqueda full-text en español (`tsvector`) + `pg_trgm`; luego `pgvector` para IA. |
| Ingesta | **GitHub Actions cron** (cada 30-60 min) con un script Node | Gratis, en Linux, con logs. El Cron de Vercel Hobby es solo diario. |
| Correo | Resend (u otro con capa gratis), enviado **desde el servidor** | Elimina el relay de EmailJS. |
| Canales extra | Bot de Telegram + Web Push (PWA) | Gratis. WhatsApp cobra por mensaje: solo si hay financiamiento. |

**Restricción clave — cuota de la API.** El ticket de Mercado Público tiene límite diario de consultas (documentado en ~10.000/día; **verificar**). `licitaciones.json?fecha=` trae la lista con pocos campos y el detalle exige 1 consulta por código. Con ~3.000 publicaciones/día y ~8.000 abiertas no alcanza para refrescar todo cada hora. Estrategia:
- Lista diaria por fecha y estado → detalle solo de lo nuevo.
- Re-consultar abiertas por prioridad (cierre próximo, con usuarios siguiéndolas).
- Historia y adjudicaciones desde **Datos Abiertos de ChileCompra** (descargas masivas), no desde la API.

## 4. Hoja de ruta

Cada paso dice **cómo se demuestra** que funciona.

### Fase 0 — Ordenar la casa y cerrar riesgos (sitio actual, sin migrar)
1. Agregar base del repo desde `dotfiles/templates/` (`CHANGELOG.md`, `AGENTS.md`, `CLAUDE.md`, `.github/`). → El PR muestra los checks changelog, zizmor y gitleaks en verde.
2. Quitar EmailJS del navegador. **Cambio de enfoque:** en vez de un endpoint de correo (un relay con límite por IP en serverless sigue siendo abusable), las alertas de cierre se descargan como `.ics` con recordatorios y el resultado de adjudicación se muestra en pantalla. El correo real llega en la Fase 2 con cuentas. → `grep emailjs` vacío en `index.html` y `assets/`. ✅
3. Escapar datos de la API (`textContent` en vez de HTML). → Prueba en Node con `Nombre = <img onerror>`: queda como texto en la celda. ✅
4. Corregir IVA. → Total $119.000 da neto $100.000 e IVA $19.000 (prueba en Node). ✅
5. Quitar bloqueo de clic derecho. ✅ **Repuesto en 5.4.0 por pedido del dueño del repo y por la convención común de `AGENTS.md` ("toda web bloquea el menú contextual"), pero acotado:** sigue disponible sobre enlaces con destino y campos de texto, de modo que no rompe "abrir en otra pestaña", copiar el enlace, pegar ni el corrector. La decisión que sigue en pie es la otra mitad de la frase: **no protege nada**, así que en el cliente no va ningún secreto. → `tests/unidad.test.ts`: el menú se respeta sobre `a[href]`, `input`, `textarea`, `select` y `contenteditable`, y se bloquea en el resto, incluido el caso en que el objetivo del evento no sabe responder `closest`. ✅
6. **Manual (dueño del repo):** rotar el ticket de ChileCompra, que está en el historial público de git (commit `4810d29`), y regenerar las claves de EmailJS (o borrar el servicio). → El ticket nuevo solo está en Vercel; el viejo devuelve error en la API. ✅ El viejo ya está revocado (verificado el 2026-12-21: `Codigo 203, Ticket no válido`). ❌ Falta pedir el ticket nuevo y cargarlo en Vercel, en los secretos de GitHub y en el `.env` local. EmailJS: sin verificar.
7. Pendiente de verificar en navegador real: buscar una licitación en producción (preview de Vercel), descargar el `.ics` e importarlo en Google Calendar.

### Fase 1 — Nueva plataforma: buscador abierto
1. Proyecto Next.js 16 + TS (npm, no pnpm: ya estaba instalado), con selector de tema Sistema/Claro/Oscuro. → `npm run build` y `typecheck` en CI. ✅ (Falta probar en navegador que el tema persista al recargar.)
2. Esquema: `licitaciones` (con `tsvector` en español sin tildes), `items` (rubro = segmento UNSPSC), `consultas_api`. `organismos`, `proveedores` y `adjudicaciones` separadas quedan para la Fase 3. → Migración aplicada en una base vacía en CI. ✅
3. Ingesta (`lib/ingesta.ts`, cron cada hora) idempotente, con presupuesto por corrida (300), tope diario propio (8.000 de 10.000) y corte ante 429/5xx. → `tests/db.test.ts`: dos corridas no duplican, la tercera gasta 1 consulta, respeta presupuesto y tope. ✅
4. Buscador sin registro: palabra (sin tildes), región, rubro, organismo, monto, fecha de cierre, estado y orden; un código exacto lleva a su ficha. → Test: "aseo" + Región del Biobío devuelve solo la abierta; el filtro por organismo devuelve solo la del organismo 7001; "cierra hasta" deja la que cierra en 7 días y no la de 14. ✅
5. Ficha SEO `/licitacion/[codigo]` (base o, si no está, API en vivo con caché de 15 min), `sitemap.xml` con hasta 45.000 fichas, `robots.txt`. → Prueba local con API falsa: 200, título y canonical, `<script>` del nombre escapado, 3 visitas = 1 consulta, código inexistente o inválido = 404. ✅ `/organismo`, `/organismo/[codigo]`, `/rubro` y `/rubro/[codigo]`, con sus conteos y enlaces desde la ficha, en el sitemap. → Pruebas de base en CI (fichas y listados) y, sin base, las rutas responden 200 los índices y 404 las fichas. ✅ Lighthouse y Search Console: pendientes (necesitan el preview con datos).
6. Interfaz nueva (5.4.0). Regla de diseño: **el verde es el acento, no el fondo**; las superficies son neutras y el color aparece donde significa algo (la acción principal, el foco y el estado de una licitación). Cabecera fija y translúcida, encabezado destacado en la portada, buscador con el campo principal más grande, tarjetas con elevación, estado de la licitación coloreado por etapa y tablas con encabezado fijo. Los estilos en línea repartidos por las páginas pasaron a clases utilitarias, porque el mismo "texto chico y suave" aparecía con tres tamaños distintos. → Verificado: `npm run build` y `npm run typecheck` limpios, 28 pruebas en verde, CSS con llaves balanceadas y sin variables usadas sin definir, ninguna clase de los `.tsx` sin estilo, las rutas `/`, `/acerca-de`, `/privacidad`, `/organismo` y `/rubro` responden 200 contra `npm start` y el `contextmenu` viaja en el bundle del cliente. ❌ **No verificado en un navegador real** (esta sesión no tiene uno): falta mirar el tema claro, el oscuro y el móvil, y confirmar que el tema persiste al recargar.
7. Compra Ágil: **contrato confirmado el 2026-12-21** en la "Guía de Uso API Compra Ágil v2", versión 3.0 de mayo 2026 (PDF enlazado desde https://www.chilecompra.gob.cl/api/). Es una API distinta de la de licitaciones, no una sección de la misma:

   | Qué | Cómo |
   |---|---|
   | URL base | `https://api2.mercadopublico.cl` |
   | Endpoints | `GET /v2/compra-agil` (listado paginado) y `GET /v2/compra-agil/{codigo}` (detalle) |
   | Autenticación | Header `ticket: <ticket>`. **No va en la query string.** Sin él, 401 |
   | Cuota | Diaria por ticket, según el tipo de ticket (la guía no da el número); al agotarla, 429 con `Retry-After`. El contador se reinicia por día calendario |
   | Sincronización | `ttl_cambio_ms` (cambios en los últimos X ms) **o** `cambio_desde`/`cambio_hasta` (ISO-8601, excluyentes entre sí) |
   | Otros filtros | `publicado_desde`/`publicado_hasta`, `estado` (`publicada`, `cerrada`, `desierta`, `cancelada`, `proveedor_seleccionado`, `oc_emitida`; admite coma), `region` (1 a 16, admite coma), `id` **o** `q` (excluyentes) |
   | Paginación | `tamano_pagina` (por defecto 15, **mínimo 10** y máximo 50) y `numero_pagina` (desde 1); la respuesta trae `payload.paginacion.total_paginas` y `total_resultados`. El mínimo no está en la guía: con 3 responde 400 diciendo "tamano_pagina debe estar entre 10 y 50". **`total_resultados` se topa en 10.000**, así que una ventana que devuelva más no se puede recorrer entera y hay que partirla |
   | Orden | `ordenar_por=FechaUltimaModificacion` (por defecto) o `FechaPublicacion` |
   | Respuesta | `{"success":"OK","trace":null,"payload":{...},"errors":null}`; el listado va en `payload.items[]` |
   | Campos del listado | `codigo` (ej. `1057539-228-COT26`), `nombre`, `estado.codigo`/`glosa`, `convocatoria.estado_convocatoria` (1 = primer llamado, 2 = segundo), `fechas.fecha_publicacion`/`fecha_cierre`/`fecha_ultimo_cambio`, `montos.monto_disponible_clp`, `institucion.organismo_comprador`/`rut`/`region`/`nombre_region`, `resumen.total_ofertas_recibidas` |
   | Campos del detalle | Lo anterior más `descripcion`, `entrega` (`direccion_entrega`, `plazo_entrega_dias`), `presupuesto` (`tipo_presupuesto`, `presupuesto_estimado`, `monto_disponible_clp`), `productos_solicitados[]` (`codigo_producto` UNSPSC de 8 dígitos, `nombre`, `descripcion`, `cantidad`, `unidad_medida`), `proveedores_cotizando[]`, `documentos[]`, `motivos`, `flags` y **`id_orden_compra` en la raíz**, no `orden_compra.id_orden_compra` como dice la guía |

   Limitaciones que advierte la propia guía: **no existe filtro por organismo** (hay que filtrar por `region` y después por `institucion.rut` en nuestra base); el estado `oc_emitida` no aparece en la práctica; y varios campos de `proveedores_cotizando[]` están documentados pero no confirmados en la respuesta real.

   → **Verificado el 2026-12-27 con el ticket del `.env`, 14 consultas en vivo. El ticket sirve para api2** (el de 2026-12-21 estaba revocado y daba 401; este responde 200). Lo que se confirmó y lo que cambió respecto de la guía:

   - **Listado y detalle funcionan.** 1.890 compras ágiles en estado `publicada` ahora mismo; `region=13` deja 679 y la región del primero cuadra. El detalle responde en unos 7 s, que es lento pero sirve para una ingesta por lotes.
   - **La sincronización incremental funciona y es barata.** `cambio_desde` devuelve 30 en las últimas 6 horas, 515 en las últimas 24 y el tope de 10.000 en 7 días. Un día entero son unas 11 consultas a 50 por página: nada frente a la cuota.
   - **`oc_emitida` no es un estado válido**, al revés de lo que dice la guía: responde 400 con "Valores permitidos: publicada, cerrada, desierta, cancelada, proveedor_seleccionado". Y `estado=proveedor_seleccionado` devuelve **0 resultados**, así que en la práctica ese estado tampoco se puede usar.
   - **El detalle trae campos que la guía no menciona** (`documentos[]`, `motivos`, `flags`, `fechas.fecha_cierre_primer_llamado`/`fecha_cierre_segundo_llamado`) y mueve `id_orden_compra` a la raíz.
   - **La cuota no se informa en las cabeceras.** No hay `RateLimit` ni `Retry-After` en la respuesta buena: el presupuesto hay que llevarlo por nuestra cuenta, como ya hace `consultas_api`.

   → **El hallazgo que cambia el plan: `proveedores_cotizando[]` viene vacío.** Se probaron tres compras ágiles cerradas que declaran 4, 11 y 11 ofertas recibidas en `resumen.total_ofertas_recibidas`, y en las tres el arreglo llegó con cero elementos. Las cotizaciones perdedoras —lo único para lo que el paso 7 reservaba el ticket— **no están expuestas en esta API**. Mientras eso siga así, el paso 7 no se puede hacer: no es cosa de escribir el código, es que el dato no viene. Queda como pendiente de volver a comprobar, no como trabajo por hacer.

   → **Lo que el ticket sí desbloquea es la Fase 7, paso 6:** la compra ágil **abierta** en la misma lista. El listado entrega código, nombre, estado, fechas de cierre, monto disponible, organismo con su RUT y región; el detalle agrega la descripción y los `productos_solicitados[]` con su UNSPSC, que es exactamente lo que el calce necesita para cruzarlas con el perfil. Eso sí se puede hacer hoy.

   Implementación propuesta: tabla propia `compras_agiles` (el modelo no calza con `licitaciones`: hay cotizaciones y llamados, no ofertas), ingesta incremental con `cambio_desde`/`cambio_hasta` desde la última corrida (barata: 1 consulta por página de 50, unas 11 al día), su propio contador en `consultas_api` porque la cuota es de otra API, y sección `/compra-agil` con buscador y ficha, enlazada desde el buscador de licitaciones.
8. `privacidad`, `acerca-de`, `ads.txt` y AdSense migrados; `/index.html`, `/acerca-de.html` y `/privacidad.html` redirigen con 308. → Comprobado con `next start`. ✅

**Puesta en marcha (manual, dueño del repo):**
1. Crear el proyecto en supabase.com (región São Paulo, plan gratis).
2. Vercel → Settings → Environment Variables: `DATABASE_URL` = pooler en modo transacción (puerto 6543), para Preview y Production. **Ese pooler deja colgadas sin error las consultas que comparten conexión**, así que el código las manda una tras otra y nunca con `Promise.all`; está explicado en `db()` (corregido en 5.12.2, después de que colgara la portada en producción).
3. GitHub → Settings → Secrets → Actions: `DATABASE_URL` = pooler en **modo sesión** (puerto 5432) y `MP_API_TICKET`. **La conexión directa (`db.<ref>.supabase.co`) no sirve acá:** resuelve solo a IPv6 y los runners de GitHub son IPv4, así que el error es un tiempo de espera agotado sin explicación. Verificado el 2026-12-27.
4. Actions → Ingesta → Run workflow (crea las tablas y trae la primera tanda). Con 300 consultas por hora, el detalle de todas las activas tarda ~1 día.

**Datos de la API confirmados** (https://www.chilecompra.cl/api/): 10.000 consultas diarias por ticket, monitoreo por IP, descargas masivas recomendadas de 22:00 a 07:00, y quien republique debe citar como fuente a la Dirección ChileCompra (ya está en el pie y en cada ficha). Sin confirmar: los campos exactos del listado `estado=activas` (la ingesta solo depende de `CodigoExterno`).

### Fase 2 — Alertas reales y seguimiento (lo que más cobran)
1. Cuenta con login por enlace al correo (Supabase Auth), sin contraseña. → Registro, logout y re-login funcionan; doble clic en "enviar enlace" no crea dos cuentas.
2. Búsquedas guardadas → resumen diario por correo, sin límite de alertas. → Test con una búsqueda guardada y licitación de prueba: llega 1 correo, no 2.
3. Avisos de cierre (72/48/24/1 h) y de cambio de estado (adjudicada, desierta, segundo llamado, extensión de plazo). → Test con fechas simuladas.
4. Favoritos, notas y exportación del calendario `.ics`. → El `.ics` abre en Google Calendar.
5. Telegram y Web Push. → Mensaje de prueba recibido en ambos.

### Fase 3 — Inteligencia de mercado gratis
1. Carga histórica desde Datos Abiertos (licitaciones + órdenes de compra). **El contrato de esos archivos quedó verificado el 2026-12-21 y está en la Fase 6**, que es donde se implementa el lector; aquí queda lo que se construye encima. → Conteos por mes cuadran con los publicados por ChileCompra (±1%).
2. Ficha de organismo: cuánto compra, qué, a quién. Ficha de proveedor: qué gana, dónde, win rate. → Comparar 3 casos a mano contra mercadopublico.cl.
3. Historial de precios por producto (UNSPSC) desde órdenes de compra. → Gráfico de un producto común (resma de papel) con valores verificables.
4. Plan Anual de Compras por organismo, si la fuente lo permite. → Fuente confirmada en este PLAN.

### Fase 4 — IA con costo controlado
1. Búsqueda semántica con `pgvector` (embeddings calculados una vez por licitación en la ingesta). → "hago mantención de áreas verdes" encuentra licitaciones de "jardinería" y "paisajismo".
2. Resumen de bases bajo demanda, cacheado por licitación (se paga una vez, lo ven todos). → Costo por resumen registrado; límite diario global.

### Fase 5 — Sostenibilidad
- AdSense en páginas de alto tráfico, sin tapar el contenido; botón de aporte voluntario.
- Página "Transparencia" con costos reales mensuales.
- API pública propia (con límite) para que otros construyan encima: refuerza la misión.

### Fase 6 — Panel dentro de Mercado Público: licitaciones y Compra Ágil

La idea: que al abrir **cualquier** licitación o Compra Ágil en mercadopublico.cl aparezca ahí mismo lo que Mercado Eficiente sabe de ella, sin cuenta y sin salir de la página. `oferente.cl` hace esto **solo para Compra Ágil**; cubrir también las licitaciones es la diferencia, y es la parte barata, porque esos datos ya están en nuestra base.

**Cómo está hecha la extensión de oferente** (leída de la copia instalada, versión 1.1.2 del 2026-12-15; se mira la arquitectura y los permisos, no se copia su código):

| Qué | Cómo |
|---|---|
| Tamaño | 98 KB en disco, 4 archivos de código, sin framework: `background.js` (125 líneas), `content.js` (551), `ofertas.js` (166), `popup.js` (80) |
| Permisos | `alarms`, `notifications`, `storage`. **Sin `tabs`, sin `cookies`, sin `scripting`** |
| `host_permissions` | Solo `https://oferente.cl/*`. **Ninguno sobre mercadopublico.cl**: le basta el `content_script` |
| Inyección | `content.js` en `https://*.mercadopublico.cl/*` (`all_frames`) y `ofertas.js` solo en `https://compra-agil.mercadopublico.cl/*` |
| Autenticación | No hay token en la extensión: todo va a `https://oferente.cl/extension/*` con `credentials: "include"`, o sea la cookie de sesión del propio sitio. `externally_connectable` desde `https://oferente.cl/*` para enlazar la cuenta |
| Endpoints | `/extension/estado`, `/extension/compras/{codigo}`, `/extension/ofertas`, `/extension/ofertas/{codigo}` |
| Detección | `/\b\d{2,9}-\d{1,6}-COT\d{2}\b/` sobre la URL y, si ahí no está, sobre el texto de la página; `setInterval` de 1,5 s para seguir la navegación del portal |
| Alertas | `chrome.alarms` cada 1 minuto con sesión de Mercado Público viva y cada 10 sin ella, y `chrome.notifications` cuando aparece algo nuevo |

Tres cosas que solo se ven en el código:

- **Solo entiende Compra Ágil.** El patrón exige `-COT##`, así que en una licitación (`-LE##`, `-LP##`, `-LR##`…) el panel no aparece. Nuestro `PATRON_CODIGO` ya cubre las dos familias.
- **Sí lee la cookie de sesión del portal**, `access_token_ccr`, aunque la ficha de la tienda diga que no. Lo que hace con ella es acotado y su propio comentario lo dice: decodifica el JWT, se queda con `exp` y manda solo esa hora de vencimiento; el token no sale de la página. Es más honesto de lo que parecía desde afuera, pero la ficha está mal redactada.
- **El llenado del formulario existe y es automático.** `ofertas.js` está marcado en el código como experimento, actúa en `/resumen-cotizacion/{codigo}` y nunca aprieta enviar ni marca la declaración jurada; pero `background.js` **abre pestañas en segundo plano** con el formulario cuando hay una oferta lista. Esa es la parte que no replicamos.

**La autenticación por cookie del propio sitio es lo mejor de su diseño y conviene copiarla** (el patrón, no el código): la extensión no guarda secretos, no pide `host_permissions` sobre el portal y el sitio decide qué responde. En nuestro caso, además, el panel de licitaciones no necesita sesión de ninguna clase, porque todo es público.

**De dónde sale cada dato**, cruzado con el contrato de la API Compra Ágil v2 (paso 6 de la Fase 1):

| Lo que muestra | Fuente | ¿Lo tenemos? |
|---|---|---|
| Licitación: organismo, montos, fechas, ítems, estado | Nuestra tabla `licitaciones` + `items` | **Sí, hoy.** Es la ficha que ya existe |
| Licitación: cuánto compra este organismo, a quién, con qué frecuencia | Agregados de `/organismo/[codigo]`, ya escritos | **Sí, hoy** |
| Licitación: a qué precio se gana (rango) | `MontoUnitarioOferta` de **todas** las ofertas, ganadoras y perdedoras | **Sí**, desde Datos Abiertos y sin ticket |
| Compra Ágil: a qué precio se gana (rango) | El precio pagado sale de las OC; las cotizaciones perdedoras, de `proveedores_cotizando[]` | Parcial sin ticket, completo con él |
| Compra Ágil: cuánto se pagó por cada producto | `codigoProductoONU` + `precioNeto` de las OC con `EsCompraAgil = Si` | **Sí**, desde Datos Abiertos y sin ticket |
| Quién ganó compras parecidas y a cuánto | Lo mismo, agrupado por producto y organismo | Sí |
| Cómo compra ese organismo (% del presupuesto que adjudica, si gana la más barata, días hasta la OC) | Agregados por `institucion.rut` sobre las cerradas | Sí |
| Probabilidad de ganar | Histórico cruzado con el RUT del proveedor | Sí, pero exige que el usuario diga su RUT |
| Ojo con / checklist (visita a terreno, muestras, experiencia) | `FechaVisitaTerreno`, `CriteriosEvaluacion` y reglas de texto sobre la descripción | **Sí**, desde Datos Abiertos |
| Ojo con / checklist (visita a terreno, muestras, experiencia) | Reglas de texto sobre `descripcion` y `presupuesto` | Sí, hay que escribir las reglas |
| Si puedes cotizar (habilidad, inscripción) | Registro de Proveedores | **No.** Otra fuente |
| Cómo paga el organismo (días de pago) | `FormaPago` y los días entre `FechaEnvio` y `FechaAceptacion` de sus OC | **Sí**, aproximado, desde Datos Abiertos |

**El histórico no sale de la API: sale de Datos Abiertos, y es mejor de lo que esperábamos.** Verificado el 2026-12-21 contra https://datos-abiertos.chilecompra.cl/ y sus archivos en `transparenciachc.blob.core.windows.net`. Esto reemplaza al análisis de cuota que antes mandaba en esta fase: para el histórico **no se necesita ticket**.

| Qué | Cómo |
|---|---|
| Licitaciones | `https://transparenciachc.blob.core.windows.net/lic-da/{año}-{mes}.zip` |
| Órdenes de compra | `https://transparenciachc.blob.core.windows.net/oc-da/{año}-{mes}.zip` |
| Periodo | Un archivo por mes, de 1 a 12; el 13 da 404 |
| Contenido | Un solo CSV por ZIP, separado por `;`, con campos entre comillas y **codificado en Latin-1**, no UTF-8 |
| Tamaño | Licitaciones: ~14 MB comprimido, **233 MB de CSV** por mes. Órdenes de compra: ~66-110 MB comprimido, **515 MB de CSV** para los 21 días de diciembre de 2026 (unos 735 MB al mes) |
| Actualización | El mes en curso se regenera a diario (el CSV de `oc-da/2026-12.zip` estaba fechado a las 07:16 del mismo día). Los meses viejos también cambian de fecha, así que hay que mirar `ETag` y `Last-Modified` para no reprocesar |
| Rangos HTTP | **No sirven**: el servidor ignora `Range` y responde 200 con el archivo completo. No se puede leer solo la cola del ZIP |
| Números | Separador decimal **siempre coma**, nunca separador de miles (comprobado sobre 150.000 filas de los dos CSV). Pero parte de los montos viene en **notación científica con coma** (`1,07e+08`), que es la fuente redondeando a dos o tres cifras significativas: el monto exacto se perdió en el origen |
| Velocidad medida | Un mes de licitaciones (118.536 filas) en **3,4 s con 19 MB** de memoria; un mes de órdenes de compra (304.009 filas) en **8,2 s con 34 MB**. El histórico completo son minutos de CPU, no meses |
| Rendimiento del filtro | En los 21 días de diciembre de 2026: 104.386 órdenes de compra, de las cuales **44.868 son Compra Ágil** (135.795 líneas), **todas** con código de producto UNSPSC y precio neto, sobre 7.916 productos distintos |

**Lo que trae el CSV de licitaciones** (110 columnas): además de todo lo de la ficha, una fila **por línea de producto y por oferta**, con `NumeroOferentes`, `RutProveedor`, `NombreProveedor`, `MontoUnitarioOferta`, `Valor Total Ofertado`, `CantidadAdjudicada`, `MontoLineaAdjudica` y `Oferta seleccionada`. Es decir: **las ofertas perdedoras con su precio unitario**, que es justo lo que arma el "a qué precio se gana". También `CriteriosEvaluacion`, `FechaVisitaTerreno`, `CantidadReclamos` y `CodigoProductoONU`, que cubren el "ojo con" y el checklist.

**Lo que trae el CSV de órdenes de compra** (79 columnas): una fila por línea de la OC, con la bandera **`EsCompraAgil`** (`Si`/`No`/`NA`), `codigoProductoONU`, `cantidad`, `precioNeto`, `totalLineaNeto`, `NombreProveedor`, `FormaPago`, `TipoDespacho`, `PromedioCalificacion` y `CodigoLicitacion`, que amarra la OC con su licitación. Las OC de Compra Ágil llevan código `…-PC26`, distinto del `…-COT26` del proceso.

Consecuencia: **el 90 % del panel sale de estos archivos y sin ticket.** Para licitaciones queda completo, ofertas perdedoras incluidas. Para Compra Ágil queda el ganador y el precio pagado por producto; lo único que sigue exigiendo la API v2 son las **cotizaciones perdedoras** de Compra Ágil, que afinan el rango pero no son imprescindibles para abrir.

**El cuello de botella ya no es la cuota: es el almacenamiento.** Son del orden de 1 GB de CSV al mes entre los dos archivos, unos 12 GB al año, contra los 500 MB del plan gratis de Supabase. La regla de diseño que sale de ahí: **las filas crudas no se guardan.** La ingesta transforma y descarta.

1. Corre en GitHub Actions, no en el PC de nadie. Y no hace falta ni disco: el lector descomprime desde la respuesta HTTP en streaming, con 19 a 34 MB de memoria. **Nada se escribe en el equipo del dueño ni en el runner.**
2. En Postgres solo quedan dos cosas: las licitaciones y compras **vigentes** (lo que el buscador ya guarda hoy) y **agregados** por `codigoProductoONU` × organismo × mes (cuántas observaciones, precio unitario mediano y sus cuartiles, cuántos proveedores, qué porcentaje del presupuesto se adjudicó). Un agregado pesa bytes; la fila cruda pesa kilobytes.
3. Cada archivo procesado se anota con su `ETag`, para saltarse los meses que no cambiaron.
4. El CSV se lee con un parser que respeta las comillas: hay `;` dentro de las descripciones, y partir por `;` desalinea las columnas. Comprobado: al partir a la bruta, aparecen códigos de licitación en la columna de `EsCompraAgil`.
5. Los montos que vienen en notación científica se cuentan aparte: la fuente los redondeó a dos o tres cifras significativas, así que entran al agregado pero el agregado declara cuántos de sus datos son aproximados. Son el 2,0 % de los precios unitarios de las ofertas y cerca de un tercio de los montos estimados.

**Pasos.** Los seis primeros **no necesitan ticket**: solo Supabase conectado. El ticket aparece recién en el paso 7 y para una sola cosa.

1. `lib/datosAbiertos.ts`: lector en streaming (descomprime el ZIP al vuelo con `zlib`, parser de CSV incremental que respeta comillas y saltos de línea dentro de un campo, convierte de Latin-1 a UTF-8) que entrega filas sin cargar nada en memoria ni escribir en disco. Entrega `string[]` y no objetos, porque son millones de filas y 110 claves por fila no se justifican. → **Hecho y verificado (5.3.0).** 19 pruebas: `;` dentro de comillas, tildes en Latin-1, comillas dobles, salto de línea dentro de un campo, CRLF, última fila sin salto, ZIP sin comprimir, ZIP con tamaños en cero y directorio central al final, archivo que no es ZIP, formatos numéricos y `ETag`. La prueba que más vale: **leer los mismos bytes en trozos de 1, 2, 3, 7, 13 y 64 bytes da exactamente el mismo resultado**, que es lo que demuestra que el parser es de verdad incremental. Contra los archivos reales: enero de licitaciones son 118.536 filas y 7.198 licitaciones en **3,4 s con 19 MB** de memoria; diciembre de órdenes de compra son 304.009 filas y 104.386 órdenes en **8,2 s con 34 MB**; **cero filas desalineadas** en los dos.
2. Tabla `archivos_procesados` y la regla de saltarse el mes cuyo `ETag` no cambió. ✅ (5.5.0) La clave es (`fuente`, `anio`, `mes`) y no un `periodo` de texto, porque la carga histórica del paso 5 recorre los meses hacia atrás y `"2026-1"` no se ordena bien como texto. Guarda `etag`, `filas` (líneas del CSV) y `registros` (licitaciones u órdenes distintas). La fila se escribe **al terminar** el mes: si la corrida se cae a la mitad no queda registro y el mes se reprocesa entero, que es lo correcto porque los agregados se recalculan. `debeProcesar()` es conservadora a propósito: sin registro previo, o sin `ETag` con qué comparar, procesa; saltarse un mes por error deja un hueco silencioso en los agregados, mientras que procesarlo de más solo cuesta CPU. Los `ETag` se normalizan antes de comparar, porque el mismo archivo llega como `"abc"` o como `W/"abc"` según el proxy que responda, y eso no es un cambio. → `tests/db.test.ts`: registrar el mismo mes dos veces actualiza la fila y no agrega otra; el mismo `ETag` (también en su forma débil) hace que no se procese; uno distinto sí; sin `ETag` se procesa; las fuentes no se pisan; los meses salen del más nuevo al más viejo; y la base rechaza una fuente inventada y el mes 13. `tests/unidad.test.ts`: `normalizarEtag` y `debeProcesar` sin base. ✅
3. Agregados de licitaciones: por `CodigoProductoONU` × organismo × mes, el precio unitario mediano con sus cuartiles, cuántas ofertas y cuántos proveedores, y qué porcentaje del presupuesto se adjudicó; además el `win rate` por `RutProveedor`. Se guardan los agregados, **no las filas**. → Test con datos de prueba: las medianas cuadran a mano y la base no crece con el número de filas leídas. ✅ (5.6.0) `lib/agregadosLicitaciones.ts` + migración 003, probado a mano y contra Postgres real. **Sin verificar:** los nombres de columna de código de licitación, organismo (`CodigoOrganismo`) y presupuesto (`MontoEstimado`) no están en este PLAN ni se probaron contra un encabezado real (no se descargó el archivo); `COLUMNAS` acepta alternativas y falla con mensaje claro si no encuentra una. Revisar contra el CSV real antes de la carga histórica. El mes del agregado es el del archivo, y el % adjudicado es lo adjudicado en el grupo sobre el presupuesto de sus licitaciones (aproximación: el presupuesto es de toda la licitación, no del producto).
4. Lo mismo para órdenes de compra, filtrando `EsCompraAgil = Si`, con el precio pagado por producto y los días entre `FechaEnvio` y `FechaAceptacion` como indicador de cómo paga el organismo. → Test equivalente; un mes real procesado en el runner termina dentro del límite de tiempo de Actions.
5. Workflow de carga histórica, que recorre los meses hacia atrás desde el actual y se detiene cuando se acaba el tiempo, para retomar en la corrida siguiente. → Dos corridas parciales dejan el mismo resultado que una completa.
6. `GET /api/panel/[codigo]` y la extensión Manifest V3: `content_script` en `https://*.mercadopublico.cl/*`, `host_permissions` solo sobre `mercadoeficiente.cl`, sin `cookies` ni `scripting`, panel en un `shadow DOM`, código detectado con `PATRON_CODIGO`, que ya cubre licitaciones y Compra Ágil. → Cargada descomprimida en Brave y en Chrome sobre una licitación real, muestra los mismos números que `/licitacion/[codigo]`; un código inválido no pinta nada. **Hecho en 5.10.0 y 5.12.0:** endpoint y extensión leen la ficha y, desde 5.12.0, el precio ofertado en licitaciones de cada producto (un grupo por producto, con su n, mínimo 5 ofertas). Faltan los precios pagados en Compra Ágil (`agregados_ordenes`) y el rango de licitaciones del mismo organismo en el panel. Sin verificar: la carga en Chrome/Brave sobre una licitación real; solo se probó el endpoint (400 y 404), `preciosDePanel` contra Postgres y la sintaxis de la extensión.
7. **Bloqueado por la fuente, no por nosotros (verificado el 2026-12-27).** Las **cotizaciones perdedoras** de Compra Ágil solo podrían salir de `proveedores_cotizando[]` del detalle de la API v2, y ese arreglo viene vacío incluso en compras cerradas que declaran 11 ofertas recibidas. El ticket funciona; el dato no está. Queda para volver a comprobar más adelante, no como trabajo pendiente. Lo que sí desbloqueó el ticket es el paso 6 de la Fase 7.
8. **Hecho en parte (5.11.0): `/producto/[unspsc]` con licitaciones** (mínimo 5 ofertas, cada grupo con su n, sin sumar medianas, en el `sitemap.xml`). Falta `/compra-agil` y `/compra-agil/[codigo]` (necesitan el paso 7, con ticket) y sumar las órdenes de Compra Ágil al producto (PR del paso 4). Páginas públicas `/compra-agil`, `/compra-agil/[codigo]` y `/producto/[unspsc]` ("cuánto se paga por X", con licitaciones y Compra Ágil juntas), sin cuenta. → Prueba local como el resto de las fichas; en el `sitemap.xml`. Cada número se muestra con su `n` y nunca con menos de 5 observaciones. Esto es lo que oferente deja detrás de un login.

**Lo que no se hace, y es deliberado:** llenar el formulario de oferta del portal ni abrir pestañas con él. Aunque oferente nunca envía la cotización ni marca la declaración jurada, esa parte toca la sesión de un proveedor en un portal de compras públicas, es la que puede costar la cuenta de desarrollador, y no aporta ningún dato. Nuestro panel informa y no escribe nada en Mercado Público.

### Fase 7 — "Mi lista de hoy": el panel personalizado, sin cuenta

La réplica de `https://oferente.cl/oportunidades`, que es su vista con sesión y lo que justifica sus $14.990 + IVA al mes. Oferente la describe así: "Oferente te dice qué Compras Ágiles cotizar y a qué precio". Nosotros hacemos lo mismo **sin registro y también para licitaciones**.

**No hizo falta ingeniería inversa por inspección: el contrato es público.** Verificado el 2026-12-27 en `https://api.oferente.cl/openapi.json` (OpenAPI 3.1, ~238 KB, servido por lo que parece FastAPI: `operationId` con forma `live_api_v1_health_live_get` y errores `HTTPValidationError`). La página `/oportunidades` llega vacía porque se pinta con JavaScript tras el login, pero el esquema trae cada campo, filtro y orden con su nombre exacto. Eso es la especificación; no se copia código ni datos suyos.

**Lo que expone su API, en lo que nos importa:**

| Operación | Para qué |
|---|---|
| `GET /api/v1/company/opportunities` | La lista de hoy, con filtros y el calce contra el perfil |
| `GET /api/v1/company/opportunities/{code}` | Ficha completa: líneas, adjuntos, exigencias, precios, historia con el organismo |
| `PUT .../mark` | Marcar siguiendo, descartada, ofertada, ganada, perdida |
| `GET .../quote` | Precio de referencia de cada línea |
| `GET .../attachments/search` y `/text` | Buscar y leer dentro de los adjuntos |
| `GET /api/v1/company/agil/competitors`, `/versus`, `/insight`, `/history` | Quién te gana, dónde ganas, por qué pierdes |
| `GET /api/v1/agil/item-prices` | Precio pagado por ítem, con `p25`/`p50`/`p75` y ejemplos |
| `GET /api/v1/public/abiertas`, `/compras/{code}`, `/{kind}`, `/mercado` | Su parte pública, sin sesión |

Autenticación: `Authorization: Bearer ofk_…`, llaves que crea un administrador en Conexiones. Las operaciones que escriben aceptan `X-Dry-Run: true`. Nada de eso aplica a nosotros, porque no vamos a tener cuentas.

**Los campos de la lista** (`Abierta`): `code`, `name`, `buyer_name`, `buyer_rut`, `budget_gross`, `closes_at`, `first_seen_at`, `offers_received`, `region` (1 a 16), `rubro`, `expected_bidders`, `award_estimate_gross`. El envoltorio trae las facetas ya contadas: `total`, `page`, `per_page`, `rubros`, `regiones`, `cruces`, `monto`, `organismos`. Detalle que importa al tipar: **`budget_gross` viaja como string decimal, no como número**, igual que haremos nosotros con `numeric` de Postgres para no perder precisión.

**Los filtros** de `GET /company/opportunities`, que son el mapa de lo que un proveedor realmente pregunta: `q` + `search_in` (`todo`|`nombre`|`lineas`), `region`, `closing` (`hoy`|`manana`|`semana`), `rubro[]`, `kind` (`bien`|`servicio`|`mixto`), `mine`, `min_gross`, `no_offers`, `no_visit`, `since`, `min_fit` (0 a 100), `provable`, `include_blocked`, `include_discarded`, `include_excluded`, `clients`, `repeat`, `state[]`. Orden: `cierre|monto|calce|conviene|competencia`. Paginación: `page`, `per_page` (1 a 200, 20 por defecto).

**Los campos que de verdad valen** están en la ficha (`FichaResponse`, ~60 campos): `fit`, `fit_parts`, `fit_parts_why`, `matched_keywords`, `keywords_in_attachments`, `expected_bidders`, `win_chance_pct`, `win_reasons`, `budget_reliable`, `missing_annexes`, `blocked`, `warnings`, `possible_requirements`, `undeclared`, más `lines[]` con `paid` (`p25`/`p50`/`p75` pagado) y `band` (deciles de oferta `p10` a `p90`, `cheapest_wins_pct`, `runner_up_gap_pct`, `median_bidders`). Su pie declara la fuente: "Fuente: Datos Abiertos de ChileCompra, Compras Ágiles cerradas desde 2025", **la misma que ya usa nuestra Fase 6**, así que todo lo derivado es reproducible.

#### Decisión: perfil local, sin cuenta

Su lista de hoy depende de un perfil de empresa, y el proyecto es sin registro. Se resuelve guardando el perfil **en el navegador** y mandándolo como parámetros de consulta. Decisión del dueño, 2026-12-27.

El perfil vive en `localStorage` bajo una clave versionada (`me.perfil.v1`), y es: `palabras[]` (qué vendes, máximo 20), `excluir[]` (lo que descarta), `rubros[]`, `region`, `despacho[]` (a qué regiones llegas), `montoMin`, `rut` (opcional) y `marcas` (`{codigo: {estado, razon, nota, fecha}}`, con los mismos cinco estados de oferente). Consecuencias, dichas sin adornos:

- **Se gana:** cero registro, cero correos guardados, nada que filtrar, y la Ley 21.719 casi no entra porque no hay base de datos de personas. El panel funciona al primer clic, sin confirmar un correo.
- **Se pierde:** no hay correo con las compras nuevas (eso queda en la Fase 2, que sí exige cuenta), el perfil no se sincroniza entre el teléfono y el computador, y se borra al limpiar el navegador. Mitigación barata: exportar e importar el perfil como un JSON, y un enlace permanente con el perfil codificado en la URL para compartirlo o guardarlo como favorito.
- **El RUT** solo se usa para el `win rate` del proveedor, que ya se calcula en `win_rate_proveedores`. **No viaja en ninguna URL**, y esto corrige lo que decía antes este plan: un middleware nuestro no puede sacarlo del registro de peticiones, porque la plataforma anota la ruta completa con su cadena de consulta antes de que corra código nuestro. Va en la cabecera `X-Rut-Proveedor` de la consulta, que no entra en ese registro, y el enlace para compartir el perfil tampoco lo lleva. El RUT de una persona natural con giro es dato personal; el de una SpA no.

#### El calce tiene que ser auditable, no una caja negra

Oferente publica `fit` (0 a 100) con `fit_parts` y `fit_parts_why`, y esa es la parte imitable: un número que explica de dónde salió. El nuestro se calcula en el servidor, con partes declaradas:

| Parte | Cómo | De dónde sale |
|---|---|---|
| Producto | Las `palabras[]` contra el `tsvector` `busqueda` que ya existe (`es_sin_tildes`, así que "construccion" calza con "construcción") y contra el `codigo_producto_onu` de `items` | `licitaciones.busqueda`, `items` |
| Rubro | `rubros[]` contra el rubro de la compra | `licitaciones` |
| Territorio | `region` y `despacho[]` contra `licitaciones.region` y `comuna` | `licitaciones` |
| Monto | `monto_estimado` contra `montoMin` | `licitaciones` |
| Exigencias | Descuenta por visita a terreno, muestras, experiencia y anexos exigidos | `CriteriosEvaluacion`, `FechaVisitaTerreno` y reglas de texto (Fase 6) |
| Exclusión | Las `excluir[]` sacan la compra de la lista y dicen cuál palabra la sacó | perfil local |

Cada parte entrega su aporte y su porqué, y la interfaz los muestra. Nada de modelos opacos: si el calce dice 72, se puede ver qué sumó y qué restó. El `n` de cada precio se sigue mostrando y nada se publica con menos de 5 observaciones, como ya hace `/producto/[unspsc]`.

El orden `conviene` merece su definición explícita, porque es el único que mezcla: **calce × monto esperado ÷ oferentes esperados**, con el monto esperado tomado de la mediana adjudicada del grupo y los oferentes de `median_bidders`. Se declara en pantalla; no es un secreto comercial.

#### De dónde sale cada dato del panel

| Lo que muestra oferente | ¿Lo tenemos? |
|---|---|
| Listado filtrado, facetas, orden, paginación | **Sí (5.17.0)**, sobre `licitaciones` + `items` y `compras_agiles` + `compras_agiles_productos`, con las dos familias en la misma lista y la fila diciendo cuál es cuál |
| Precio de referencia por línea (`paid`, `band`) | **Sí**, desde los agregados de la Fase 6 (sin ticket) |
| Oferentes esperados y si gana la más barata | **Sí**, `agregados_licitaciones` |
| Probabilidad de ganar (`win_chance_pct`) | **Sí**, con el RUT que ponga el usuario, desde `win_rate_proveedores` |
| Clientes que volvieron a comprarte (`clients`, `repeat`) | **Sí**, cruzando el RUT con las órdenes de compra |
| Quién te gana y por qué pierdes (`competitors`, `versus`) | **Sí**, desde las ofertas perdedoras del CSV de licitaciones |
| Buscar dentro de los adjuntos | **No.** Exige descargar y leer los adjuntos del portal; queda fuera de esta fase |
| Si puedes cotizar (habilidad, inscripción) | **No.** Registro de Proveedores, otra fuente |
| Correo con compras nuevas | **No**, y a propósito: eso exige cuenta y vive en la Fase 2 |

#### Pasos

1. `lib/perfil.ts`: el perfil local, su validación, su versión, y la codificación a URL y de vuelta. Sin dependencias nuevas. → Pruebas: un perfil inválido o de otra versión no rompe la página, se cae al perfil vacío; codificar y decodificar da el mismo objeto; 20 palabras es el tope y la 21 se rechaza con mensaje. ✅ **(5.13.0)** `tests/perfil.test.ts`, 10 pruebas. El RUT se valida con su dígito verificador y, si está mal escrito, se descarta con aviso en vez de viajar a la consulta. Las marcas **no** van en el enlace para compartir: son notas privadas sobre en qué se está ofertando. `leerPerfil` y `guardarPerfil` toleran el navegador que no deja usar `localStorage` (modo privado).
2. `lib/calce.ts`: el cálculo del calce con sus partes y sus porqués, puro, sin base de datos. → Pruebas de mesa con casos escritos a mano, incluyendo el que debe dar 0 y el que debe quedar excluido por palabra. ✅ **(5.13.0)** `tests/calce.test.ts`, 13 pruebas. Pesos sobre 100: producto 45, rubro 20, territorio 20, monto 15, y las exigencias solo descuentan, con tope de 25 puntos. Dos decisiones que conviene recordar: una palabra calza **como palabra** y no como trozo de otra ("maniobra" no es "obra"), y el dato que nos falta a nosotros (rubro sin ítems cargados, compra sin región o sin monto publicado) da media parte y lo dice, en vez de castigar a la compra por un hueco nuestro. `conviene()` queda declarado como calce × monto esperado ÷ oferentes esperados.
3. `GET /api/lista`: la consulta con los filtros de arriba, paginada, que devuelve los ítems **y** las facetas contadas. → Pruebas contra Postgres: cada filtro reduce el conjunto, el orden es el pedido, `per_page` tiene tope, y los parámetros inventados dan 422 y no un 500.
4. `/mi-lista`: la pantalla. Configurar el perfil, la lista, las marcas, y el detalle de por qué calza. El perfil se guarda al salir del campo, no con un botón de guardar. → Probada a mano con entrada vacía, doble envío, recarga, y con el navegador sin `localStorage` disponible.
5. Exportar e importar el perfil como JSON. Las marcas y las notas ya quedaron en el paso 4, probadas con recarga; falta el archivo, que es además la única forma de llevarse el RUT a otro equipo, porque no va en el enlace. → Importar un JSON ajeno no pisa nada sin confirmación. ✅ **(5.15.0)** El archivo lleva un sobre (`formato` y `version`) porque un `.json` suelto no trae contexto: sin él, cualquier archivo elegido por error se leería como un perfil y, al no entenderse, dejaría uno vacío encima del que estaba guardado. `desdeArchivo()` o devuelve el perfil o devuelve `error` con `perfil` en `null`, nunca algo a medias, y esa es la invariante que protege al perfil guardado: sin perfil que ofrecer no hay nada que confirmar. Verificado en Chrome con archivos de verdad en el campo de archivo: exportar baja el archivo con el RUT y las marcas dentro; un archivo ajeno da el error y deja el perfil intacto; uno nuestro pide confirmación mostrando qué hay ahora y qué trae, y mientras tanto `localStorage` no cambia; cancelar no toca nada; confirmar reemplaza, vuelve a consultar y sobrevive a la recarga; y el archivo exportado al empezar devuelve el perfil original, con sus marcas. Sin errores de consola.
6. Compra Ágil abierta en la misma lista. ✅ **(5.16.0 la ingesta, 5.17.0 la lista y la pantalla)** La ingesta dejó las tablas `compras_agiles` y `compras_agiles_productos`, el cliente de la API v2, el listado entero en cada corrida con el detalle por presupuesto, la cuota en columna propia con techo compartido y su job en el workflow. Encima de eso, `GET /api/lista` consulta las dos tablas por separado —no con un `union`, porque no tienen las mismas columnas— y las junta ya convertidas en `ItemLista`, con un filtro `tipo` (`todas`, `licitacion`, `compra-agil`) y una faceta que las cuenta. Cada fila dice de cuál se trata, y lo que no aplica viene en `null` en vez de rellenarse con el equivalente más parecido: el tope de gasto va en `montoDisponible` y el estimado en `montoEstimado`, nunca los dos; las cotizaciones recibidas van en `cotizaciones` y la expectativa histórica en `oferentesEsperados`; el llamado va en `llamado` y una licitación no lo tiene. → Las dos cosas que había que resolver quedaron resueltas, y una tercera apareció al hacerlo:
   - **Las regiones.** `lib/regiones.ts` normaliza los nombres de las dos API con una clave que ignora tildes, puntuación y las palabras que no distinguen nada, más los 16 nombres oficiales con sus alias cortos. Así `O´Higgins` de la v2 y `O'Higgins` de la v1 son una sola región en el calce, en las facetas y en el selector del perfil. Sin esto, un proveedor de O'Higgins no habría visto sus compras ágiles y el selector habría mostrado la región dos veces, cada una con la mitad de la cuenta. Se normaliza al comparar y no al ingerir: las tablas guardan lo que la fuente dijo.
   - **El monto.** La comparación es la misma —no se inventa un factor para castigar al tope, que sería justo el modelo opaco que este proyecto evita—, pero el porqué dice lo que es: "Hasta $5.000.000 (es el tope disponible, no un estimado), así que puede llegar a tu mínimo…, aunque lo adjudicado suele ser menos". En la fila se lee "Hasta" y no "Monto".
   - **Lo que apareció: no hay monto esperado ni competencia histórica para Compra Ágil.** `agregados_licitaciones` y `agregados_ordenes` se indexan por código de organismo y la API v2 solo entrega su RUT, que es otro identificador. Así que esos dos números vienen en `null` y el orden "conviene" se apoya solo en el calce, igual que una licitación de un organismo sin historia; no se usa el tope disponible como si fuera monto esperado, porque inflaría a toda la familia frente a las licitaciones. En su lugar la fila muestra algo mejor para quien cotiza hoy: cuántas cotizaciones lleva de verdad. Cruzar RUT con código de organismo queda pendiente, y es lo que desbloquearía el orden "conviene" para Compra Ágil.
   - **Lo que falta y es de otro paso:** la compra ágil no tiene ficha propia (`/compra-agil/[codigo]` es el paso 8 de la Fase 6), así que su título no es un enlace. Prometer una página que daría 404 sería peor que no enlazar.
   → Verificado con 10 pruebas nuevas contra Postgres (las dos familias en la misma lista, el filtro por tipo, O'Higgins de las dos API como una sola región, el tope de gasto en el calce, el rubro desde los productos solicitados, la compra sin detalle, los tres órdenes mezclados y la exclusión por palabra) y 4 puras más. Y en Chrome, con la respuesta de `/api/lista` interceptada por CDP porque la base de producción todavía no tenía la tabla: las tres filas con su etiqueta y su monto rotulado como corresponde, el selector de tipo con sus cuentas, el porqué de una compra ágil sin detalle, y el tema oscuro. Sin errores de consola.
   → **Verificado con datos reales en producción el 2026-12-27**, ya sin interceptar nada: la ingesta corrió por `workflow_dispatch` y dejó **1.888 compras ágiles abiertas** (1.846 con cierre aún por delante), 112 con detalle y 238 productos, sin un solo error; las tablas de la migración `006` quedaron creadas. `GET /api/lista?tipo=compra-agil` devuelve esas 1.846 y la faceta cuenta las dos familias. En Chrome, con un perfil de prueba, "Mi lista" trae 324 compras en 17 páginas con su etiqueta "Compra Ágil", su "Hasta: $…" rotulado como tope disponible y sus cotizaciones recibidas; 28 px de aire bajo la cabecera, pie de 640 px y sin errores de consola, en tema claro y oscuro.

7. **`/proveedor/[rut]`: la historia de un proveedor.** Es lo que oferente expone como `competitors`, `versus`, `insight` e `history`, y lo que el dueño pidió con sus palabras: "solo con mi rut empresa sabe todo: qué perdí, con quién, cuánto gané". ✅ **(5.19.0, los datos)** La migración `007` agrega `ofertas` —una fila por (licitación, proveedor), no por línea— y `proveedores` con los nombres, y `lib/proveedor.ts` las consulta. Falta la pantalla, que va en su propio PR.
   - **Por qué se guardan TODAS las ofertas y no solo las del RUT consultado.** La decisión anterior era guardar bajo demanda, tomada sin medir. Medido: son **314.960 ofertas** entre 34.319 proveedores en los nueve meses cargados, unos **100 MB** sobre los 175 MB que ya usa la base, de 500 del plan gratis. Guardarlas todas hace la página instantánea para cualquier RUT; la alternativa obligaba a recorrer los CSV en cada consulta nueva, unos 7 minutos, lo que no se puede hacer desde una página web. El costo es que acota cuánto histórico anterior a 2026-04 se podrá cargar después sin podar algo: `agregados_ordenes` ya pesa 118 MB. Decisión del dueño, 2026-12-27.
   - **Los montos solo se comparan entre ofertas de las mismas líneas.** `monto` es la suma de los precios unitarios de las líneas que ofertó, porque el CSV no trae la cantidad por línea. Entre oferentes de la misma licitación sirve, pero solo si cubren el mismo número de líneas: quien ofertó a 3 de 5 suma menos sin ser más barato. El resumen dice cuántas de las perdidas son comparables en vez de callar la diferencia.
   - **El bug que apareció al hacerlo:** el historial del perfil en `/api/lista` **nunca devolvió nada**. El código normalizaba el RUT a `78307503-2` y la base guardaba `78.307.503-2`. Estaba tapado por el error del win rate: aunque hubiera calzado, las victorias estaban en cero. Ahora el RUT se canoniza al ingerir y la base guarda una sola forma.
   - **Falta reprocesar** los nueve meses con "forzar" para llenar `ofertas`: la migración crea las tablas vacías y el dato está en los CSV.
   → Verificado con 6 pruebas puras y 7 contra Postgres, entre ellas el caso que de verdad importa y que el dueño vive: perder ofertando más barato que quien ganó.

**Lo que no se replica, y es deliberado:** llenar el formulario de oferta del portal, las llaves de API por empresa, los miembros del equipo y los borradores de oferta. Lo primero por la razón que ya está escrita en la Fase 6; el resto porque son consecuencia de tener cuentas, que es justo lo que no vamos a tener.

## 5. Riesgos

- **Cuota de la API** y cambios de formato de ChileCompra → caché, Datos Abiertos, monitoreo de la ingesta.
- **Costos** si el tráfico crece (Supabase, correo, IA) → topes duros y página de transparencia.
- **Volumen de Datos Abiertos**: ~1 GB de CSV al mes entre licitaciones y órdenes de compra, unos 12 GB al año, contra 500 MB del plan gratis de Supabase → la ingesta guarda agregados y descarta las filas crudas; el procesamiento vive en el runner de Actions, no en la base.
- **Términos de uso**: solo datos públicos de ChileCompra. No copiar contenido ni datos procesados de la competencia.
- **Datos personales** (correos de usuarios) → política de privacidad actualizada (Ley 19.628 y Ley 21.719).
- **Tiempo de un solo desarrollador** → fases cortas, cada una deja algo usable.
- **Seis montos adjudicados imposibles contaminan cualquier suma** (detectado el 2026-12-27, tras reprocesar los nueve meses). De las 117.541 filas de `agregados_licitaciones`, **seis suman $8.548 billones** y las otras 117.535 suman **$4,1 billones**, que repartidos en nueve meses dan ~$456 mil millones al mes y cuadran con los $480 mil millones medidos a mano sobre el CSV de septiembre. El peor: noviembre, organismo `262897`, producto `80101604`, con `adjudicado` = **6.889.000.000.000.000** sobre un presupuesto de $160 millones; y 6.889 billones es exactamente el cuadrado de 83 millones, que es justo el precio mediano de ese grupo, como si la cantidad de la línea se hubiera llenado con el precio. **No está resuelto si es basura digitada en Mercado Público o un error nuestro leyendo `MontoLineaAdjudica`**: a favor de lo primero, 117.535 filas salen bien y la verificación independiente cuadró; a favor de lo segundo, el patrón del cuadrado es demasiado regular para un dedazo. Para saberlo hay que mirar esas líneas en el CSV de noviembre. **Mientras tanto, ninguna pantalla debe sumar montos adjudicados sin acotar los extremos**, porque seis filas dominarían cualquier ranking o total.
- **Vercel dejó de desplegar el 2026-12-27** (no el 22-12, como decía el diagnóstico anterior; corregido el mismo 27). Ese diagnóstico miraba solo los despliegues que Vercel **registra en GitHub**, y el último de esos es `ad68cc3` (PR #13, 22-12 02:25 UTC). Pero producción no servía esa versión: servía `3aa7d47` (PR #22, **27-12 15:24**, 5.12.0), un despliegue que nunca quedó registrado en GitHub. Se distingue probando rutas que existan en un commit y no en otro, **no por el número de versión**: el PR #25 seguía declarando 5.12.0 en `package.json`, así que la versión no separa nada y hay que mirar el commit. `/producto/80101504` y `/api/panel/[codigo]` responden 200 y aparecen en `3aa7d47`; `/mi-lista` y `/api/lista` dan 404 y aparecen en `0b275d7` (16:26, PR #25), que es posterior. Entre esas dos cotas queda fijado qué commit está en el aire. **El corte tiene hora exacta:** el PR #22 (15:24, rama `dannlebeau/…`) fue el último que disparó un despliegue; el PR #23 (15:52, rama `CISTAM/…`) ya no, ni ninguno de los 26 merges siguientes. El traslado del repo ocurrió entre esas dos horas, y Vercel siguió clonando `github.com/dannlebeau/mercadoeficiente`: el clon funciona porque GitHub redirige, pero los avisos de push nuevos dejaron de llegar. **Lo arregló una persona en el panel de Vercel**, reconectando el proyecto a `CISTAM/mercadoeficiente` (27-12 ~22:20 UTC); no hubo nada que cambiar en el código. Ojo con dos trampas al salir de esto: *Redeploy* reconstruye el mismo commit viejo, por mucho que el build salga verde, y **reconectar no despliega por sí solo** —hace falta un push nuevo, así que es el primer merge posterior el que se lleva de una los 26 commits atrasados. **Confirmado el 27-12 a las 22:35 UTC:** el push de la rama `chore/despliegue-reconectado` disparó un despliegue de vista previa en Vercel, lo que prueba que la conexión quedó viva. Lección para la próxima: `gh api repos/<dueño>/<repo>/deployments` **no basta** para saber qué hay en producción, porque un despliegue puede no quedar registrado ahí; hay que probar rutas que solo existan en la versión que se sospecha.

## 6. Próximo paso

Con las fases 0 y 1 en `main`, lo que falta para que el sitio tenga datos es **conectar Supabase**. El ticket nuevo también hace falta, pero solo para lo que está abierto hoy: el histórico con ofertas y precios sale de Datos Abiertos sin ticket.

El orden propuesto es **Fase 6 antes que la Fase 2**: el panel dentro de Mercado Público es lo que hoy nadie da gratis para licitaciones, se apoya en la ingesta y las fichas que ya existen, y sus páginas públicas traen tráfico orgánico, mientras que las alertas de la Fase 2 exigen cuentas y correo.

Dentro de la Fase 6, **los pasos 1 a 6 no necesitan ticket**: el lector de Datos Abiertos, los agregados de licitaciones y de Compra Ágil, el endpoint del panel y la extensión. El ticket aparecía recién en el paso 7, y solo para las cotizaciones perdedoras de Compra Ágil; ese paso quedó bloqueado porque la API no expone ese dato. El ticket sí sirve, y lo que desbloquea es el paso 6 de la Fase 7.

Después de la Fase 6 viene la **Fase 7**, que es la réplica sin cuenta de `oferente.cl/oportunidades`: su contrato completo quedó verificado el 2026-12-27 desde `https://api.oferente.cl/openapi.json`, así que no hay nada que adivinar. Se apoya entera en los agregados de la Fase 6, por lo que no tiene sentido empezarla antes de que haya datos circulando.

**El bloqueo sigue siendo uno solo y no es técnico:** el repo no tiene ningún secreto, así que la ingesta horaria corre y se salta sola, y la carga histórica nunca ha corrido. Con `DATABASE_URL` de Supabase puesta como secreto del repo y como variable en Vercel se desbloquea todo lo que no necesita ticket, en los servidores de GitHub y sin escribir nada en el equipo del dueño.

---

## 7. Cumplimiento de AdSense (revisión del 2026-12-31)

El sustento del proyecto son los anuncios, así que el sitio tiene que pasar la revisión de AdSense, no solo mostrar el script. Revisado contra producción: la cuenta es `pub-1842499606253396`, `ads.txt` está bien y coincide, los **Auto ads están ACTIVADOS** para `mercadoeficiente.cl` (por eso no hace falta ninguna unidad `<ins>`) y la optimización automática, desactivada, que no influye.

**Hecho en 5.25.0** (ver `CHANGELOG.md`): el script fuera del layout global, los nombres de organismo en `/producto`, el correo de contacto, el dominio canónico sin `www` y el `noindex` de las páginas de producto sin nombre.

**Pendiente, y nada de esto es código:**

1. **Mensaje de consentimiento (CMP).** No hay ninguno. Google exige un CMP certificado para el tráfico del EEE y Reino Unido; el suyo propio es gratis y se activa en AdSense → Privacidad y mensajería. Es requisito del programa aunque el tráfico sea casi todo chileno.
2. **Licitaciones abiertas circulando.** Un buscador de licitaciones sin licitaciones abiertas se rechaza por contenido insuficiente, y hoy `/organismo` y `/rubro` muestran "0 abiertas" en todas sus filas. El ticket ya está puesto y funciona desde el 2026-12-27: lo que faltaba era el 429 que mataba cada corrida de ingesta, diagnosticado en la sección 8 y arreglado en 5.25.1. **No apretar "Solicitar revisión" hasta que el directorio muestre números distintos de cero.**
3. **Nombres de producto.** Con el ticket entran solos por `items`. La otra salida, si el ticket se demora, es incorporar un catálogo UNSPSC en español; el CSV masivo no trae el nombre, solo `CodigoProductoONU` (ver 4.6, "Lo que trae el CSV").

Mientras 2 y 3 no estén, el sitio ofrece a los buscadores 41 URLs en vez de 5.041. Es a propósito: pocas páginas con contenido real valen más en la revisión que miles de plantillas numeradas.

---

## 8. El 429 de la API de licitaciones (diagnóstico del 2026-12-31)

El ticket está puesto desde el 2026-12-27 y funciona en los dos lados: en GitHub Actions y en Vercel. Lo que faltaba no era el ticket; era que **cada corrida moría al primer 429** habiendo gastado 3 a 9 consultas de las 300 que tenía.

**Lo verificado:**

- Las ocho últimas corridas terminan igual, a toda hora (01:57, 04:40, 06:37, 09:26, 13:37, 17:43, 21:16, 23:41 UTC): entre 1 y 7 detalles y `"cortadaPor":"Mercado Público respondió 429"`. Unas 15 a 20 consultas al día contra una cuota documentada de 10.000: **no es la cuota diaria**.
- Compra Ágil, en la misma corrida y con la misma pausa de 400 ms, hace sus 150 consultas con cero errores. El 429 es del endpoint de licitaciones.
- El cron `17 * * * *` **no corre cada hora**: las corridas van separadas por 4 a 8 horas, unas 3,5 al día. GitHub descarta eventos `schedule` en repos con poca actividad. No hay nada que arreglar ahí; se compensa con corridas más productivas.
- `guardarListado` guarda 3.410 licitaciones activas, pero solo nombre, estado y fecha de cierre. El organismo, la región, el monto y los ítems vienen del detalle: por eso `/organismo` muestra "0 abiertas" en todas sus filas con el listado completo en la base.
- El sitio compite por el mismo cupo: la ficha `1509-79-LE26` se pinta completa sin estar en la base, o sea que `lib/ficha.ts` la trajo en vivo desde Vercel con el mismo ticket. Son 3.385 licitaciones sin detalle guardado, cada una capaz de disparar una llamada cuando un rastreador la visita.

**Arreglado en 5.25.1:** un 429 o un 5xx ya no corta la corrida: espera y reintenta el mismo código duplicando la espera (5 s, 10 s, 20 s), y solo corta si persiste. La pausa sube a 1 s, y la pausa, los reintentos y la espera son configurables por variable de entorno e input del workflow, para medir sin tocar código.

**Medido el 2026-12-31 con una corrida a mano** (pausa 1 s, presupuesto 300): `{"consultas":15,"enListado":3423,"nuevas":48,"detalladas":8,"errores":6,"esperas":5,"cortadaPor":"Mercado Público respondió 500 tras 3 reintentos"}`. El desglose del log zanja la pregunta:

- `813-135-L126` dio 429, esperó 5 s y **el reintento pasó**.
- `2080-407-LE26` dio 429, esperó 5 s y **el reintento pasó**.
- `643-57-LE26` dio **500 en los cuatro intentos** y cortó la corrida.

O sea: **el 429 era de ráfaga y se suelta en cinco segundos**. No es el ticket, no es la cuota diaria y no hace falta pedirle nada a ChileCompra. Lo que cortaba ahora era otra cosa: hay licitaciones cuyo detalle la API no entrega nunca, y como la cola pide primero las que no tienen detalle, una sola bastaba para bloquear todas las corridas. Arreglado en 5.25.2: un 5xx que persiste marca esa licitación y la corrida sigue.
**Corrida completa del 2026-12-31, con los dos arreglos puestos** (pausa 1 s, presupuesto 300, 19 minutos):

```
{"consultas":300,"enListado":3431,"nuevas":8,"detalladas":220,"errores":79,"esperas":69,"saltadas":9}
```

**220 detalles en una corrida, contra 2 o 3 antes.** Gastó el presupuesto completo sin que nada la cortara. Lo que revela el detalle de esos números:

- **43 de las 300 consultas dieron 429** aun a 1 por segundo (un 14 %), y los reintentos los absorbieron todos. O sea: el 429 a este ritmo es normal y tolerable, no una señal de que algo esté mal.
- **9 licitaciones responden 500 siempre** (`1431841-88-LE26`, `5363-4-LE26`, `796290-15-LE26`, `582-18-LE26`, `643-56-LE26`, `643-57-LE26`, `3392-13-LE26` y dos más). Es un defecto de la API, no del sitio.
- A 220 por corrida y ~3,5 corridas al día, las 3.400 pendientes tardan unos cinco días en entrar. Si hace falta acelerar, el techo es el `timeout-minutes: 30` del job: 300 consultas tomaron 19 minutos.

**Lo que quedó al descubierto y se arregla en 5.25.3:** el directorio seguía mostrando "0 abiertas · 6 en total" con 220 detalles adentro, porque la cola los gastó en licitaciones ya cerradas. El orden era `fecha_cierre asc` sobre una base que incluye vencidas, así que el "cierre más próximo" era el pasado más lejano. Ahora van primero las abiertas de verdad.
**Diagnóstico del 2026-12-31 (`npm run diagnostico-cola`), que descarta la sospecha anterior.** Se sospechaba que el listado de "activas" no traía fecha de cierre y que por eso el criterio del 5.25.3 no distinguía nada. **Es falso:** 4.634 de las 4.651 publicadas tienen fecha de cierre; solo 17 no la tienen. Los números de la base:

```
total 4.907 · con detalle 463 · sin detalle 4.440
abiertas de verdad (estado 5 y cierre futuro) 3.417, de ellas 196 con detalle
por estado: 5 Publicada 4.651 · 6 Cerrada 204 · 8 Adjudicada 25 · 7 Desierta 19 · 15 Revocada 6
los 15 primeros de la cola: todos estado 5 con cierre 2027-01-04
```

Así que **el arreglo del 5.25.3 funciona**: la cola pide primero licitaciones abiertas de verdad. Y el "0 abiertas" que se veía en `/organismo` después de la corrida era **caché**: la página tiene `revalidate = 3600` y la versión servida se había generado antes de que entraran las abiertas. Al regenerarse muestra 7, 6, 5, 5, 5. Lección para la próxima: antes de diagnosticar un número del sitio, mirar `Age` y `X-Vercel-Cache` en la respuesta; un `HIT` con `Age` bajo no garantiza que los datos sean posteriores a la última ingesta.

Estado del sitio al cierre del día: sitemap con **1.404 URLs** (633 producto, 463 licitación, 254 organismo, 50 rubro, 3 fijas) contra las 109 de la mañana, directorio con conteos reales y ningún código de organismo pelado.

Queda sin resolver, y conviene vigilarlo: el sitio sigue resolviendo fichas en vivo desde `lib/ficha.ts` con el mismo ticket, así que un rastreador recorriendo las 3.400 licitaciones puede provocar 429 en la ingesta. Mientras los reintentos los absorban, no es urgente.

---

## 9. Licitaciones atingentes a mi RUT (pedido del 2026-12-31)

Lo que el dueño quiere usar del sitio: **poner su RUT, de empresa o personal, y ver solo las licitaciones que le aplican**, sin tener que mirar servicios médicos u otros rubros ajenos. Es el mismo problema que resuelven los buscadores de pago, y es la razón de ser del panel de la Fase 6.

Depende por completo de que haya detalles en la base: el rubro de una licitación sale de sus ítems (`items.codigo_producto`, UNSPSC) y el historial de un RUT sale de los agregados y de `compras_ganadas`. Por eso va después del 429, no antes.

Primera versión, sin cuentas ni correo: una página donde se pega un RUT, se leen de los agregados los rubros en que ese RUT ha ofertado o ganado, y con esos rubros se filtran las licitaciones abiertas. El RUT vive en `localStorage`, como `/mi-lista`.
