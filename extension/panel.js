// Script de contenido: detecta el código en la URL o en el texto de la página y
// pinta un panel dentro de un shadow DOM. No usa innerHTML: todo el texto que
// viene del servidor entra por textContent.
(() => {
  // Mismo criterio que PATRON_CODIGO de lib/ficha.ts, pero acotado para buscar
  // DENTRO de un texto, donde `[A-Za-z0-9]{2,8}` daría falsos positivos.
  //
  // El tipo puede traer un dígito ("L1", "B2", "H2") y el año va después, así
  // que el sufijo son 2 o 3 dígitos. Con `\d{2}` fijo —como estaba— un código
  // como 3540-93-L126 o 750-1-L124 NO se detectaba y la extensión no pintaba
  // nada en esas licitaciones, aunque el servidor sí las aceptaba. Hay una
  // prueba que compara este patrón contra PATRON_CODIGO para que no se separen.
  const BUSCAR = /\b\d{1,7}-\d{1,5}-[A-Za-z]{1,3}\d{2,3}\b/;
  // Nuestro sitio responde sin `www` y redirige www -> apex; se aceptan los dos
  // porque el enlace que arma el servidor usa URL_SITIO, que lleva `www`.
  const NUESTRO = ["https://mercadoeficiente.cl/", "https://www.mercadoeficiente.cl/"];
  let actual = null;
  let anfitrion = null;

  function detectar() {
    const enUrl = BUSCAR.exec(decodeURIComponent(location.href));
    if (enUrl) return enUrl[0].toUpperCase();
    const enTexto = BUSCAR.exec((document.body && document.body.innerText || "").slice(0, 20000));
    return enTexto ? enTexto[0].toUpperCase() : null;
  }

  function quitar() {
    if (anfitrion) anfitrion.remove();
    anfitrion = null;
  }

  function el(tag, texto, clase) {
    const e = document.createElement(tag);
    if (texto !== undefined && texto !== null) e.textContent = texto;
    if (clase) e.className = clase;
    return e;
  }

  const pesos = (v) => "$ " + Math.round(Number(v)).toLocaleString("es-CL");
  const pct = (v) => Math.round(Number(v) * 100) + " %";

  function monto(p) {
    if (p.montoTotal === null) return "No informado";
    return p.moneda === "CLP" ? pesos(p.montoTotal) : Number(p.montoTotal).toLocaleString("es-CL") + " " + p.moneda;
  }

  // "¿A qué precio se gana?" y "¿Cómo compra este organismo?": lo mismo que
  // muestra la ficha del sitio. Cada número dice de cuántas licitaciones sale,
  // que es la diferencia con los paneles que solo muestran la cifra.
  function competencia(caja, c) {
    const r = c.rango;
    if (r && r.desde !== null && r.hasta !== null) {
      caja.append(el("p", "¿A qué precio se adjudica?", "t"));
      caja.append(el("p", pesos(r.desde) + " a " + pesos(r.hasta)));
      if (r.tipico !== null) caja.append(el("p", "Lo típico: " + pesos(r.tipico), "n"));
      caja.append(el("p", "De " + r.n + " licitaciones del mismo producto", "n"));
      if (r.disperso) {
        caja.append(
          el(
            "p",
            "Ojo: se adjudicaron a precios muy distintos entre sí, del " + pct(r.p25) + " al " + pct(r.p75) +
              " del presupuesto. El rango es real, pero tan ancho que no sirve para decidir un precio.",
            "av",
          ),
        );
      }
    }
    const o = c.organismo;
    if (o) {
      caja.append(el("p", "¿Cómo compra este organismo?", "t"));
      caja.append(el("p", o.licitaciones.toLocaleString("es-CL") + " licitaciones suyas", "n"));
      const lista = el("ul");
      if (o.ganaElMasBarato !== null) {
        lista.append(
          el(
            "li",
            "Gana la oferta más barata: " + pct(o.ganaElMasBarato) +
              (c.mercado !== null ? " (normal del mercado: " + pct(c.mercado) + ")" : "") +
              " · " + o.conCompetencia + " licitaciones",
          ),
        );
      }
      if (o.pagaElPresupuesto !== null) lista.append(el("li", "Adjudica, del presupuesto: " + pct(o.pagaElPresupuesto)));
      if (o.sinAdjudicar !== null) lista.append(el("li", "Termina sin adjudicar: " + pct(o.sinAdjudicar)));
      if (o.oferentesTipicos !== null) {
        lista.append(el("li", "Suelen ofertar: " + o.oferentesTipicos.toFixed(1).replace(".", ",") + " empresas (promedio)"));
      }
      if (lista.children.length) caja.append(lista);
    }
  }

  function pintar(p) {
    quitar();
    anfitrion = document.createElement("div");
    const raiz = anfitrion.attachShadow({ mode: "closed" });
    const estilo = document.createElement("style");
    estilo.textContent =
      ".caja{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:320px;max-height:70vh;overflow:auto;" +
      "background:#fff;color:#111;border:1px solid #888;border-radius:8px;padding:12px;font:13px/1.4 system-ui,sans-serif;" +
      "box-shadow:0 4px 16px rgba(0,0,0,.25)}h2{font-size:14px;margin:0 0 6px}p{margin:2px 0}.n{color:#555}" +
      ".t{font-weight:600;margin-top:10px;border-top:1px solid #e3e3e3;padding-top:8px}" +
      ".av{color:#8a4b00;background:#fff6e8;border-radius:6px;padding:6px;margin-top:4px}" +
      ".et{display:inline-block;background:#e8f0fe;color:#0b57d0;border-radius:999px;padding:1px 8px;font-size:11px}" +
      "ul{margin:4px 0;padding-left:18px}a{color:#0b57d0}button{float:right;border:0;background:none;cursor:pointer;font-size:16px}li{margin:2px 0}";
    const caja = el("div", null, "caja");
    const cerrar = el("button", "×");
    cerrar.setAttribute("aria-label", "Cerrar panel");
    cerrar.addEventListener("click", quitar);
    caja.append(cerrar, el("h2", p.nombre || p.codigo));
    if (p.compraAgil) {
      const fila = el("p");
      fila.append(el("span", "Compra Ágil", "et"));
      caja.append(fila);
    }
    caja.append(el("p", [p.codigo, p.estado, p.organismo].filter(Boolean).join(" · "), "n"));
    // En Compra Ágil el monto es el DISPONIBLE que publica el organismo, un
    // tope, no un estimado: decirle "estimado" sería cambiar lo que significa.
    caja.append(el("p", (p.compraAgil ? "Monto disponible: " : "Monto estimado: ") + monto(p)));
    if (p.compraAgil && typeof p.ofertas === "number") {
      caja.append(el("p", "Ofertas recibidas: " + p.ofertas.toLocaleString("es-CL"), "n"));
    }
    if (p.cierre) caja.append(el("p", "Cierre: " + new Date(p.cierre).toLocaleString("es-CL", { timeZone: "America/Santiago" })));
    if (p.items.length) {
      const lista = el("ul");
      for (const i of p.items) {
        lista.append(el("li", [i.producto, i.cantidad !== null ? i.cantidad + " " + (i.unidad || "") : null, i.adjudicadoA ? "→ " + i.adjudicadoA : null].filter(Boolean).join(" · ")));
      }
      caja.append(lista);
    }
    if (p.competencia) competencia(caja, p.competencia);
    // Precios ofertados en licitaciones: un grupo por producto, siempre con su n.
    if (Array.isArray(p.precios) && p.precios.length) {
      caja.append(el("p", "Precio ofertado en licitaciones", "t"));
      const lista = el("ul");
      for (const r of p.precios) {
        lista.append(el("li", r.producto + ": mediana " + pesos(r.mediana) + " (" + pesos(r.p25) + " a " + pesos(r.p75) + "), " + r.ofertas + " ofertas, " + r.mes + (r.mismoOrganismo ? "" : ", otro organismo")));
      }
      caja.append(lista);
    }
    // Solo enlaces a nuestro propio sitio.
    if (typeof p.url === "string" && NUESTRO.some((h) => p.url.startsWith(h))) {
      const a = el("a", "Ver ficha completa");
      a.href = p.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      caja.append(a);
    }
    raiz.append(estilo, caja);
    document.documentElement.append(anfitrion);
  }

  function revisar() {
    const codigo = detectar();
    if (codigo === actual) return;
    actual = codigo;
    quitar();
    if (!codigo) return;
    chrome.runtime.sendMessage({ codigo }, (panel) => {
      if (chrome.runtime.lastError || !panel || panel.codigo !== codigo || codigo !== actual) return; // inválido: no pinta nada
      pintar(panel);
    });
  }

  revisar();
  setInterval(revisar, 1500); // el portal navega sin recargar
})();
