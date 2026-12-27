"use client";

// "Mi lista de hoy" (Fase 7, paso 4): la pantalla del panel personalizado.
//
// Todo lo personal vive en el navegador. El servidor recibe el perfil en cada
// consulta, responde y no guarda nada: no hay cuenta, no hay correo y no hay
// base de datos de personas. Las marcas ni siquiera se le mandan.
//
// Regla de la pantalla, del plan: **el perfil se guarda al salir del campo, no
// con un botón de guardar.** Un botón invita a llenar todo y perderlo al
// recargar; salir del campo guarda lo que ya se escribió.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import type { FiltrosLista, ItemLista, Opcion, RespuestaLista } from "@/lib/lista";
import { CIERRES, FILTROS_POR_DEFECTO, NOMBRE_TIPO, ORDENES_LISTA, TIPOS_FILTRO, TOPE_POR_PAGINA } from "@/lib/lista";
import { formatearFechaChile } from "@/lib/fechas";
import { formatearMonto } from "@/lib/montos";
import {
  aArchivo,
  aEnlace,
  aParametros,
  borrarPerfil,
  cabecerasDePerfil,
  desdeArchivo,
  desdeEnlace,
  ESTADOS_MARCA,
  guardarPerfil,
  leerPerfil,
  nombreDeArchivo,
  MAXIMO_PALABRAS,
  normalizarPerfil,
  perfilVacio,
  perfilVacioDeVerdad,
  resumenDePerfil,
  TOPE_ARCHIVO,
  type EstadoMarca,
  type Marca,
  type PerfilLocal,
} from "@/lib/perfil";

const NOMBRE_ORDEN: Record<(typeof ORDENES_LISTA)[number], string> = {
  calce: "Las que más calzan",
  conviene: "Las que más convienen",
  cierre: "Las que cierran antes",
  monto: "Las de mayor monto",
  competencia: "Las de menos competencia",
};

const NOMBRE_CIERRE: Record<(typeof CIERRES)[number], string> = {
  hoy: "Cierran hoy",
  manana: "Cierran mañana",
  semana: "Cierran esta semana",
};

const NOMBRE_MARCA: Record<EstadoMarca, string> = {
  siguiendo: "Siguiendo",
  descartada: "Descartada",
  ofertada: "Ofertada",
  ganada: "Ganada",
  perdida: "Perdida",
};

/** El borrador de los campos de texto, tal cual se escriben. */
type Borrador = {
  palabras: string;
  excluir: string;
  region: string;
  rubros: string[];
  despacho: string[];
  montoMin: string;
  rut: string;
};

function aBorrador(p: PerfilLocal): Borrador {
  return {
    palabras: p.palabras.join(", "),
    excluir: p.excluir.join(", "),
    region: p.region ?? "",
    rubros: p.rubros,
    despacho: p.despacho,
    montoMin: p.montoMin === null ? "" : String(p.montoMin),
    rut: p.rut ?? "",
  };
}

/** Lo que de verdad cambia la consulta: si no cambia, no se vuelve a pedir. */
function huella(p: PerfilLocal): string {
  return `${aParametros(p).toString()}|${p.rut ?? ""}`;
}

export function MiLista({ regiones, rubros }: { regiones: Opcion[]; rubros: Opcion[] }) {
  // `null` mientras no se lee el navegador: en el servidor no hay perfil, y
  // pintar el formulario vacío y después llenarlo haría parpadear la página.
  const [perfil, setPerfil] = useState<PerfilLocal | null>(null);
  const [borrador, setBorrador] = useState<Borrador>(aBorrador(perfilVacio()));
  const [marcas, setMarcas] = useState<Record<string, Marca>>({});
  const [avisosPerfil, setAvisosPerfil] = useState<string[]>([]);
  const [sinAlmacenamiento, setSinAlmacenamiento] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosLista>(FILTROS_POR_DEFECTO);
  const [datos, setDatos] = useState<RespuestaLista | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verDescartadas, setVerDescartadas] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  // Lo que trae el archivo, a la espera de que la persona confirme. Mientras
  // esté acá no se tocó nada: el perfil guardado sigue siendo el suyo.
  const [pendiente, setPendiente] = useState<{ perfil: PerfilLocal; avisos: string[] } | null>(null);
  const [errorImportar, setErrorImportar] = useState<string | null>(null);

  const archivoRef = useRef<HTMLInputElement | null>(null);
  const confirmacionRef = useRef<HTMLDivElement | null>(null);
  const perfilRef = useRef<PerfilLocal | null>(null);
  perfilRef.current = perfil;

  // Carga: primero el perfil del enlace (si lo hay), si no el del navegador.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("p");
    const leido = p ? desdeEnlace(p) : { perfil: leerPerfil(), avisos: [] as string[] };
    setPerfil(leido.perfil);
    setMarcas(leido.perfil.marcas);
    setBorrador(aBorrador(leido.perfil));
    setAvisosPerfil(leido.avisos);
    // Si el navegador no deja guardar (modo privado, cookies bloqueadas), la
    // pantalla funciona igual pero hay que decir que no se va a recordar.
    if (!guardarPerfil(leido.perfil)) setSinAlmacenamiento(true);
  }, []);

  /**
   * Guarda el perfil y, si cambió lo que la consulta mira, la vuelve a pedir.
   *
   * Los campos le pasan el valor que tiene el campo al salir, leído del evento,
   * y no el del borrador: el borrador es el del render anterior, así que si el
   * cambio y la salida del campo cayeran en la misma tanda de React se guardaría
   * lo de antes. Leer el DOM en ese instante no depende de cuándo repinte React.
   */
  const comprometer = useCallback(
    (crudo: Partial<Record<keyof PerfilLocal, unknown>>) => {
      const actual = perfilRef.current;
      if (!actual) return;
      const { perfil: nuevo, avisos } = normalizarPerfil({ ...actual, ...crudo, marcas });
      setAvisosPerfil(avisos);
      setBorrador(aBorrador(nuevo));
      if (!guardarPerfil(nuevo)) setSinAlmacenamiento(true);
      if (huella(nuevo) === huella(actual)) return; // nada que volver a pedir
      setPerfil(nuevo);
      setFiltros((f) => ({ ...f, pagina: 1 }));
    },
    [marcas],
  );

  // La consulta. Se dispara solo cuando cambia el perfil o un filtro, nunca al
  // marcar: las marcas son locales y el servidor no las ve.
  useEffect(() => {
    if (!perfil) return;
    if (perfilVacioDeVerdad(perfil)) {
      setDatos(null);
      setError(null);
      return;
    }
    const corte = new AbortController();
    const parametros = aParametros(perfil);
    parametros.set("orden", filtros.orden);
    parametros.set("estado", filtros.estado);
    parametros.set("tipo", filtros.tipo);
    parametros.set("minCalce", String(filtros.minCalce));
    parametros.set("pagina", String(filtros.pagina));
    parametros.set("porPagina", String(filtros.porPagina));
    if (filtros.cierre) parametros.set("cierre", filtros.cierre);
    if (filtros.q) parametros.set("q", filtros.q);

    setCargando(true);
    setError(null);
    fetch(`/api/lista?${parametros.toString()}`, {
      headers: cabecerasDePerfil(perfil),
      signal: corte.signal,
    })
      .then(async (r) => {
        const cuerpo = await r.json().catch(() => null);
        if (!r.ok) throw new Error(cuerpo?.error ?? `La consulta falló (${r.status}).`);
        setDatos(cuerpo as RespuestaLista);
      })
      .catch((e: unknown) => {
        if (corte.signal.aborted) return;
        setDatos(null);
        setError(e instanceof Error ? e.message : "No se pudo consultar la lista.");
      })
      .finally(() => {
        if (!corte.signal.aborted) setCargando(false);
      });
    return () => corte.abort();
  }, [perfil, filtros]);

  const marcar = useCallback(
    (codigo: string, estado: EstadoMarca | null) => {
      setMarcas((previas) => {
        const nuevas = { ...previas };
        if (estado === null) delete nuevas[codigo];
        else nuevas[codigo] = { ...nuevas[codigo], estado, fecha: new Date().toISOString() };
        const base = perfilRef.current;
        if (base && !guardarPerfil({ ...base, marcas: nuevas })) setSinAlmacenamiento(true);
        return nuevas;
      });
    },
    [],
  );

  const anotar = useCallback((codigo: string, nota: string) => {
    setMarcas((previas) => {
      const marca = previas[codigo];
      if (!marca) return previas;
      const nuevas = { ...previas, [codigo]: { ...marca, nota: nota.trim() || undefined } };
      const base = perfilRef.current;
      if (base && !guardarPerfil({ ...base, marcas: nuevas })) setSinAlmacenamiento(true);
      return nuevas;
    });
  }, []);

  /**
   * Baja el perfil como archivo. Se arma en el navegador y no pasa por ningún
   * servidor: es la misma razón por la que existe el perfil local.
   */
  const exportar = useCallback(() => {
    const actual = perfilRef.current;
    if (!actual) return;
    const texto = aArchivo({ ...actual, marcas });
    const url = URL.createObjectURL(new Blob([texto], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nombreDeArchivo();
    // El enlace va al documento y la limpieza queda para la vuelta siguiente.
    // Medido en Chrome: revocar en la misma vuelta del clic también funciona,
    // así que esto no arregla nada acá; es la precaución para los navegadores
    // que sí sueltan el Blob antes de leerlo, y para Firefox, que no sigue el
    // clic de un enlace que no está en el documento. El Blob hay que soltarlo
    // igual, porque si no queda retenido mientras viva la pestaña.
    document.body.append(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 0);
  }, [marcas]);

  /**
   * Lee el archivo elegido y lo deja esperando confirmación. No guarda nada:
   * eso lo hace `aplicarImportado`, y solo si la persona dice que sí.
   */
  const elegirArchivo = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const campo = e.currentTarget;
    const archivo = campo.files?.[0];
    // Se limpia el campo al tiro: si no, elegir el mismo archivo otra vez (tras
    // cancelar) no dispara `change` y el botón parece roto.
    campo.value = "";
    if (!archivo) return;
    setPendiente(null);
    if (archivo.size > TOPE_ARCHIVO) {
      // El tamaño se mira antes de leer: un archivo enorme no se carga a memoria
      // solo para descubrir que no era nuestro.
      setErrorImportar(`"${archivo.name}" pesa demasiado para ser un perfil nuestro.`);
      return;
    }
    let texto: string;
    try {
      texto = await archivo.text();
    } catch {
      setErrorImportar("No se pudo leer el archivo.");
      return;
    }
    const { perfil: leido, avisos, error: fallo } = desdeArchivo(texto);
    if (!leido) {
      setErrorImportar(fallo);
      return;
    }
    setErrorImportar(null);
    setPendiente({ perfil: leido, avisos });
  }, []);

  // El panel de confirmación aparece abajo del botón, así que el foco va a él:
  // con lector de pantalla, si no, elegir el archivo parece no hacer nada y la
  // pregunta que decide si se pisa el perfil se queda sin leer.
  useEffect(() => {
    if (pendiente) confirmacionRef.current?.focus();
  }, [pendiente]);

  /** Recién acá se pisa el perfil guardado, con la confirmación ya dada. */
  const aplicarImportado = useCallback(() => {
    if (!pendiente) return;
    setPerfil(pendiente.perfil);
    setMarcas(pendiente.perfil.marcas);
    setBorrador(aBorrador(pendiente.perfil));
    setAvisosPerfil(pendiente.avisos);
    setFiltros((f) => ({ ...f, pagina: 1 }));
    if (!guardarPerfil(pendiente.perfil)) setSinAlmacenamiento(true);
    setPendiente(null);
  }, [pendiente]);

  const enlace = useMemo(() => {
    if (!perfil || perfilVacioDeVerdad(perfil)) return null;
    return `${window.location.origin}/mi-lista?p=${aEnlace(perfil)}`;
  }, [perfil]);

  const visibles = useMemo(() => {
    const items = datos?.items ?? [];
    return verDescartadas ? items : items.filter((i) => marcas[i.codigo]?.estado !== "descartada");
  }, [datos, marcas, verDescartadas]);

  const descartadasEnPagina = (datos?.items ?? []).filter((i) => marcas[i.codigo]?.estado === "descartada").length;

  if (!perfil) {
    return (
      <p className="nota" role="status">
        Leyendo tu perfil de este navegador…
      </p>
    );
  }

  const vacio = perfilVacioDeVerdad(perfil);
  // No hay nada que exportar si el perfil está en blanco y no hay marcas.
  const sinNada = vacio && Object.keys(marcas).length === 0;

  return (
    <>
      <section className="tarjeta" aria-labelledby="titulo-perfil">
        <h2 id="titulo-perfil">Tu perfil</h2>
        <p className="nota compacto-arriba">
          Se guarda en este navegador al salir de cada campo, no en un servidor nuestro. No hay cuenta ni correo.
        </p>

        <div className="buscador perfil-campos">
          <div className="campo campo-q">
            <label htmlFor="palabras">Qué vendes (hasta {MAXIMO_PALABRAS} palabras, separadas por coma)</label>
            <input
              id="palabras"
              value={borrador.palabras}
              placeholder="Ej: aseo, áreas verdes, poda, mantención de jardines"
              onChange={(e) => setBorrador({ ...borrador, palabras: e.target.value })}
              onBlur={(e) => comprometer({ palabras: e.currentTarget.value })}
            />
          </div>
          <div className="campo campo-q">
            <label htmlFor="excluir">Palabras que descartan una compra</label>
            <input
              id="excluir"
              value={borrador.excluir}
              placeholder="Ej: demolición, arriendo de maquinaria"
              onChange={(e) => setBorrador({ ...borrador, excluir: e.target.value })}
              onBlur={(e) => comprometer({ excluir: e.currentTarget.value })}
            />
          </div>
          <div className="campo">
            <label htmlFor="region">Dónde estás</label>
            <select
              id="region"
              value={borrador.region}
              onChange={(e) => {
                setBorrador({ ...borrador, region: e.target.value });
                comprometer({ region: e.target.value });
              }}
            >
              <option value="">Sin indicar</option>
              {regiones.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.etiqueta}
                </option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="montoMin">Monto mínimo que te interesa ($)</label>
            <input
              id="montoMin"
              inputMode="numeric"
              value={borrador.montoMin}
              placeholder="0"
              onChange={(e) => setBorrador({ ...borrador, montoMin: e.target.value })}
              onBlur={(e) => comprometer({ montoMin: e.currentTarget.value })}
            />
          </div>
          <div className="campo">
            <label htmlFor="rubros">Tus rubros (elige varios con Ctrl o Cmd)</label>
            <select
              id="rubros"
              multiple
              size={6}
              value={borrador.rubros}
              onChange={(e) => {
                const elegidos = [...e.target.selectedOptions].map((o) => o.value);
                setBorrador({ ...borrador, rubros: elegidos });
                comprometer({ rubros: elegidos });
              }}
            >
              {rubros.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.etiqueta} ({r.valor})
                </option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="despacho">A qué regiones despachas</label>
            <select
              id="despacho"
              multiple
              size={6}
              value={borrador.despacho}
              onChange={(e) => {
                const elegidos = [...e.target.selectedOptions].map((o) => o.value);
                setBorrador({ ...borrador, despacho: elegidos });
                comprometer({ despacho: elegidos });
              }}
            >
              {regiones.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.etiqueta}
                </option>
              ))}
            </select>
          </div>
          <div className="campo campo-q">
            <label htmlFor="rut">Tu RUT de proveedor (opcional, solo para tu historial)</label>
            <input
              id="rut"
              value={borrador.rut}
              placeholder="76.086.428-5"
              onChange={(e) => setBorrador({ ...borrador, rut: e.target.value })}
              onBlur={(e) => comprometer({ rut: e.currentTarget.value })}
            />
            <span className="sub-dato">
              No viaja en la URL ni queda en ningún registro: va en una cabecera de la consulta y se usa solo para contar
              cuántas licitaciones ofertaste y cuántas ganaste.
            </span>
          </div>
        </div>

        {avisosPerfil.length > 0 && (
          <div className="aviso" role="status">
            {avisosPerfil.join(" ")}
          </div>
        )}
        {sinAlmacenamiento && (
          <div className="aviso" role="status">
            Este navegador no deja guardar datos (modo privado o cookies bloqueadas). La lista funciona igual, pero el
            perfil se pierde al cerrar la pestaña. Copia el enlace de abajo para no perderlo.
          </div>
        )}

        <div className="acciones-perfil">
          {enlace && (
            <div className="campo campo-q">
              <label htmlFor="enlace">Enlace de tu perfil (guárdalo como favorito o ábrelo en otro equipo)</label>
              <input id="enlace" readOnly value={enlace} onFocus={(e) => e.currentTarget.select()} />
              <span className="sub-dato">No lleva tu RUT ni tus marcas: solo qué vendes, dónde y desde qué monto.</span>
            </div>
          )}
          <button
            type="button"
            className="boton boton-secundario"
            onClick={() => {
              borrarPerfil();
              const limpio = perfilVacio();
              setPerfil(limpio);
              setMarcas({});
              setBorrador(aBorrador(limpio));
              setDatos(null);
              setAvisosPerfil([]);
            }}
          >
            Borrar mi perfil de este navegador
          </button>

          <div className="respaldo">
            <button type="button" className="boton boton-secundario" onClick={exportar} disabled={sinNada}>
              Exportar mi perfil (.json)
            </button>
            <button
              type="button"
              className="boton boton-secundario"
              onClick={() => archivoRef.current?.click()}
              aria-describedby="ayuda-respaldo"
            >
              Importar desde un archivo…
            </button>
            {/*
              El campo de archivo va escondido porque el navegador no deja
              darle estilo al botón que trae, y acá hay dos botones que tienen
              que verse iguales. El que se ve es un botón de verdad, enfocable
              con el teclado, que abre este.
            */}
            <input
              ref={archivoRef}
              type="file"
              accept="application/json,.json"
              className="archivo-oculto"
              tabIndex={-1}
              aria-hidden="true"
              onChange={elegirArchivo}
            />
            <span id="ayuda-respaldo" className="sub-dato">
              El archivo sí lleva tu RUT y tus marcas, al revés que el enlace: es la copia para llevarte a otro equipo.
              Nada se importa hasta que lo confirmes.
            </span>
          </div>

          {errorImportar && (
            <div className="aviso aviso-error" role="alert">
              {errorImportar}
            </div>
          )}

          {pendiente && (
            <div
              className="importacion"
              role="group"
              aria-labelledby="titulo-importar"
              tabIndex={-1}
              ref={confirmacionRef}
            >
              <h3 id="titulo-importar">¿Reemplazar tu perfil por el del archivo?</h3>
              <p className="sub-dato">
                Esto no se puede deshacer: lo que tengas guardado en este navegador se pierde. Si quieres conservarlo,
                cancela, exporta el tuyo primero y vuelve a intentarlo.
              </p>
              <dl className="comparacion">
                <dt>Tienes ahora</dt>
                <dd>{resumenDePerfil({ ...perfil, marcas })}</dd>
                <dt>El archivo trae</dt>
                <dd>{resumenDePerfil(pendiente.perfil)}</dd>
              </dl>
              {pendiente.avisos.length > 0 && (
                <p className="sub-dato">Al leerlo: {pendiente.avisos.join(" ")}</p>
              )}
              <div className="botones-importacion">
                <button type="button" className="boton" onClick={aplicarImportado}>
                  Sí, reemplazar
                </button>
                <button type="button" className="boton boton-secundario" onClick={() => setPendiente(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {vacio ? (
        <div className="aviso" role="status">
          Escribe al menos qué vendes, o elige un rubro, y la lista aparece sola.
        </div>
      ) : (
        <section aria-labelledby="titulo-lista">
          <h2 id="titulo-lista" className="resumen-resultados">
            {cargando && !datos
              ? "Armando tu lista…"
              : datos
                ? `${datos.coinciden.toLocaleString("es-CL")} compra${datos.coinciden === 1 ? "" : "s"} para ti${
                    datos.paginas > 1 ? ` · página ${datos.pagina} de ${datos.paginas}` : ""
                  }`
                : "Tu lista"}
          </h2>

          <div className="buscador filtros-lista">
            <div className="campo">
              <label htmlFor="orden">Ordenar por</label>
              <select
                id="orden"
                value={filtros.orden}
                onChange={(e) => setFiltros({ ...filtros, orden: e.target.value as FiltrosLista["orden"], pagina: 1 })}
              >
                {ORDENES_LISTA.map((o) => (
                  <option key={o} value={o}>
                    {NOMBRE_ORDEN[o]}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="tipo">Tipo de compra</label>
              <select
                id="tipo"
                value={filtros.tipo}
                onChange={(e) => setFiltros({ ...filtros, tipo: e.target.value as FiltrosLista["tipo"], pagina: 1 })}
              >
                {TIPOS_FILTRO.map((t) => (
                  <option key={t} value={t}>
                    {/* "Las dos" y no "Licitaciones y Compra Ágil": el texto
                        largo se corta en el ancho del selector, y "Todas" ya lo
                        usa el filtro de calce que tiene al lado. */}
                    {t === "todas" ? "Las dos" : NOMBRE_TIPO[t]}
                    {/* La cuenta solo se muestra sin filtro puesto: con el
                        filtro en una familia, la otra viene en cero porque no se
                        consultó, y un "(0)" ahí diría que no hay cuando sí hay. */}
                    {datos && filtros.tipo === "todas" && t !== "todas"
                      ? ` (${datos.facetas.tipo.find((f) => f.valor === t)?.cantidad ?? 0})`
                      : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="cierre">Cierre</label>
              <select
                id="cierre"
                value={filtros.cierre ?? ""}
                onChange={(e) =>
                  setFiltros({ ...filtros, cierre: (e.target.value || undefined) as FiltrosLista["cierre"], pagina: 1 })
                }
              >
                <option value="">Cualquiera</option>
                {CIERRES.map((c) => (
                  <option key={c} value={c}>
                    {NOMBRE_CIERRE[c]}
                    {datos ? ` (${datos.facetas.cierre.find((f) => f.valor === c)?.cantidad ?? 0})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="minCalce">Calce mínimo</label>
              <select
                id="minCalce"
                value={String(filtros.minCalce)}
                onChange={(e) => setFiltros({ ...filtros, minCalce: Number(e.target.value), pagina: 1 })}
              >
                <option value="0">Todas</option>
                {["40", "60", "80"].map((v) => (
                  <option key={v} value={v}>
                    {v} o más
                    {datos ? ` (${datos.facetas.calce.find((f) => f.valor === v)?.cantidad ?? 0})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="estado">Estado</label>
              <select
                id="estado"
                value={filtros.estado}
                onChange={(e) => setFiltros({ ...filtros, estado: e.target.value as FiltrosLista["estado"], pagina: 1 })}
              >
                <option value="abiertas">Abiertas a ofertas</option>
                <option value="todas">Todas</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="porPagina">Por página</label>
              <select
                id="porPagina"
                value={String(filtros.porPagina)}
                onChange={(e) => setFiltros({ ...filtros, porPagina: Number(e.target.value), pagina: 1 })}
              >
                {[20, 50, 100, TOPE_POR_PAGINA].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {descartadasEnPagina > 0 && (
            <p className="nota">
              <label className="descartadas">
                <input type="checkbox" checked={verDescartadas} onChange={(e) => setVerDescartadas(e.target.checked)} />{" "}
                Mostrar las {descartadasEnPagina} que descartaste
              </label>
            </p>
          )}

          {/* Con cero ofertadas no se dice "ofertaste 0 y ganaste 0", que parece
              un dato y no lo es: solo significa que ese RUT no aparece en los
              meses que llevamos cargados. */}
          {datos?.historial &&
            (datos.historial.ofertadas > 0 ? (
              <p className="nota">
                Tu historial en Datos Abiertos: ofertaste {datos.historial.ofertadas.toLocaleString("es-CL")} licitaciones
                y ganaste {datos.historial.ganadas.toLocaleString("es-CL")}
                {datos.historial.tasa !== null ? ` (${Math.round(datos.historial.tasa * 100)}%)` : ""}.
              </p>
            ) : (
              <p className="nota">
                Tu RUT no aparece en los meses de Datos Abiertos que llevamos cargados, así que todavía no podemos
                mostrarte tu historial de ofertas.
              </p>
            ))}

          {datos?.avisos.map((a) => (
            <div className="aviso" role="status" key={a}>
              {a}
            </div>
          ))}

          {error && (
            <div className="aviso" role="alert">
              {error}
            </div>
          )}

          {cargando && datos && <p className="nota">Actualizando…</p>}

          {datos && visibles.length === 0 && !cargando && (
            <p className="sin-resultados">
              Nada calza todavía. Prueba con otras palabras, baja el calce mínimo o elige "Todas" en Estado.
              {datos.excluidas > 0 ? ` Tus palabras de exclusión sacaron ${datos.excluidas}.` : ""}
            </p>
          )}

          <ul className="lista-resultados">
            {visibles.map((item) => (
              <Fila
                key={item.codigo}
                item={item}
                marca={marcas[item.codigo]}
                abierta={abierta === item.codigo}
                alAbrir={() => setAbierta(abierta === item.codigo ? null : item.codigo)}
                alMarcar={(estado) => marcar(item.codigo, estado)}
                alAnotar={(nota) => anotar(item.codigo, nota)}
              />
            ))}
          </ul>

          {datos && datos.paginas > 1 && (
            <nav className="paginacion" aria-label="Páginas de tu lista">
              {datos.pagina > 1 ? (
                <button
                  type="button"
                  className="boton boton-secundario"
                  onClick={() => setFiltros({ ...filtros, pagina: datos.pagina - 1 })}
                >
                  ← Anterior
                </button>
              ) : (
                <span />
              )}
              {datos.pagina < datos.paginas ? (
                <button
                  type="button"
                  className="boton boton-secundario"
                  onClick={() => setFiltros({ ...filtros, pagina: datos.pagina + 1 })}
                >
                  Siguiente →
                </button>
              ) : (
                <span />
              )}
            </nav>
          )}
        </section>
      )}
    </>
  );
}

/** Una compra de la lista, con su calce desarmado y sus marcas. */
function Fila({
  item,
  marca,
  abierta,
  alAbrir,
  alMarcar,
  alAnotar,
}: {
  item: ItemLista;
  marca: Marca | undefined;
  abierta: boolean;
  alAbrir: () => void;
  alMarcar: (estado: EstadoMarca | null) => void;
  alAnotar: (nota: string) => void;
}) {
  const [nota, setNota] = useState(marca?.nota ?? "");

  const esAgil = item.tipo === "compra-agil";
  const monto = item.montoEstimado ?? item.montoDisponible;

  return (
    <li className="resultado resultado-calce" data-marca={marca?.estado ?? ""} data-tipo={item.tipo}>
      <div className="fila-calce">
        <span className="calce" aria-label={`Calce ${item.calce} de 100`}>
          <strong>{item.calce}</strong>
          <span aria-hidden="true">/100</span>
        </span>
        <h3>
          {/* Una compra ágil todavía no tiene ficha nuestra, así que su título
              no es un enlace: mandarlo a /licitacion/{código} daría un 404 y
              prometer una página que no existe es peor que no enlazar. */}
          {esAgil ? item.nombre : <Link href={`/licitacion/${encodeURIComponent(item.codigo)}`}>{item.nombre}</Link>}
        </h3>
      </div>
      <p className="meta">
        <span className="etiqueta-tipo" data-tipo={item.tipo}>
          {NOMBRE_TIPO[item.tipo]}
        </span>
        <span className="etiqueta" data-estado={item.estado ?? ""}>
          {item.estado ?? "Sin estado"}
        </span>
        {item.llamado !== null && item.llamado > 1 && <span className="etiqueta">Segundo llamado</span>}
        <code>{item.codigo}</code>
        {item.organismo && <span>{item.organismo}</span>}
        {item.region && <span>{item.region}</span>}
        {/* El monto de una compra ágil es hasta cuánto puede gastar el organismo
            y el de una licitación es cuánto calcula que costará: se rotulan
            distinto porque no significan lo mismo. */}
        <span>
          {esAgil ? "Hasta: " : "Monto: "}
          <span className="dato-fuerte">
            {formatearMonto(monto === null ? null : Number(monto), item.moneda ?? "CLP")}
          </span>
          {esAgil && <span className="sub-dato">tope disponible, no un estimado</span>}
        </span>
        <span>
          Cierre: <span className="dato-fuerte">{formatearFechaChile(item.cierre)}</span>
        </span>
      </p>
      {/* Esta línea solo aparece cuando hay algo que decir. Repetir "sin
          historia suficiente" en las veinte filas no informa, llena la pantalla;
          eso se explica una vez, al abrir el porqué del calce. */}
      {(item.montoEsperado !== null ||
        item.oferentesEsperados !== null ||
        item.cotizaciones !== null ||
        item.plazoEntregaDias !== null ||
        item.exigencias.length > 0) && (
        <p className="meta">
          {item.montoEsperado !== null && (
            <span>
              Suele adjudicar <span className="dato-fuerte">{formatearMonto(item.montoEsperado)}</span> en estos
              productos
              <span className="sub-dato">con {item.observaciones} ofertas históricas de este organismo</span>
            </span>
          )}
          {item.oferentesEsperados !== null && (
            <span>
              Competencia esperada: <span className="dato-fuerte">{item.oferentesEsperados}</span> oferentes
            </span>
          )}
          {/* Esto no es una expectativa: es cuántas cotizaciones lleva de verdad
              la compra ágil, que es lo que el portal informa mientras está
              abierta. Cero cotizaciones es un dato tan útil como once. */}
          {item.cotizaciones !== null && (
            <span>
              Ya cotizaron <span className="dato-fuerte">{item.cotizaciones}</span>
            </span>
          )}
          {item.plazoEntregaDias !== null && (
            <span>
              Entrega en <span className="dato-fuerte">{item.plazoEntregaDias}</span> día
              {item.plazoEntregaDias === 1 ? "" : "s"}
            </span>
          )}
          {item.exigencias.length > 0 && <span>Exige: {item.exigencias.join(", ")}</span>}
        </p>
      )}

      <button type="button" className="boton-porque" aria-expanded={abierta} onClick={alAbrir}>
        {abierta ? "Ocultar por qué calza" : `Por qué calza ${item.calce}`}
      </button>

      {abierta && (
        <div className="partes">
          <ul>
            {item.partes.map((p) => (
              <li key={p.parte}>
                <span className="parte-nombre">{p.parte}</span>
                <span className="parte-puntos">
                  {p.puntos > 0 ? "+" : ""}
                  {p.puntos}
                  {p.maximo > 0 ? ` de ${p.maximo}` : ""}
                </span>
                <span className="parte-porque">{p.porque}</span>
              </li>
            ))}
          </ul>
          {item.detallePendiente && (
            <p className="nota">
              De esta compra todavía no tenemos su detalle, así que el calce miró solo el nombre: sin la descripción y
              sin los productos, el puntaje puede subir cuando la ingesta la complete. No es un juicio sobre la compra,
              es un hueco nuestro.
            </p>
          )}
          {esAgil ? (
            <p className="nota">
              De una compra ágil no mostramos monto esperado ni competencia histórica: esos números se calculan por
              código de organismo y la API de Compra Ágil solo entrega su RUT, que es otro identificador. En cambio sí
              sabemos cuántas cotizaciones lleva, que para decidir si cotizar hoy dice más que un promedio.
            </p>
          ) : (
            item.montoEsperado === null && (
              <p className="nota">
                De esta compra no mostramos monto esperado ni competencia: este organismo tiene menos de 5 ofertas
                históricas en estos productos, y con menos que eso un promedio engaña más de lo que ayuda.
              </p>
            )
          )}
          <p className="nota compacto">
            El calce suma producto, rubro, territorio y monto, y las exigencias solo descuentan (hasta 25 puntos). El
            orden "las que más convienen" es calce × monto esperado ÷ oferentes esperados. Todo sale de los Datos
            Abiertos de ChileCompra{esAgil ? " y de la API de Compra Ágil" : ""}.
          </p>
        </div>
      )}

      <div className="marcas">
        {ESTADOS_MARCA.map((estado) => (
          <button
            key={estado}
            type="button"
            className="boton-marca"
            aria-pressed={marca?.estado === estado}
            onClick={() => alMarcar(marca?.estado === estado ? null : estado)}
          >
            {NOMBRE_MARCA[estado]}
          </button>
        ))}
      </div>

      {marca && (
        <div className="campo campo-q nota-marca">
          <label htmlFor={`nota-${item.codigo}`}>Tu nota (se guarda solo en este navegador)</label>
          <input
            id={`nota-${item.codigo}`}
            value={nota}
            placeholder="Ej: cotizar con proveedor de insumos antes del jueves"
            onChange={(e) => setNota(e.target.value)}
            onBlur={(e) => alAnotar(e.currentTarget.value)}
          />
        </div>
      )}
    </li>
  );
}
