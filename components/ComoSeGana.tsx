// "¿A qué precio se gana?" y "¿Cómo compra este organismo?" en la ficha de una
// licitación (Fase 7, paso 8). Es lo que oferente.cl muestra arriba del
// detalle, con dos diferencias: acá cada número dice de cuántas licitaciones
// sale, y no hace falta cuenta para verlo.
//
// Es un componente de servidor: consulta la base y no envía nada al cliente.
// Si no hay base, si el producto es nuevo o si el organismo compra poco, no se
// pinta nada. Un número respaldado por tres licitaciones engaña más que
// informar, y por eso `lib/competencia.ts` devuelve `null` bajo el mínimo.
import { comoCompra, ganaElMasBaratoEnElMercado, MESES_MADUROS, rangoDeAdjudicacion } from "@/lib/competencia";
import { db, hayBase } from "@/lib/db";
import { formatearMonto } from "@/lib/montos";

type Props = {
  /** UNSPSC del producto principal de la licitación. */
  producto: string | null;
  /** Código del organismo comprador. */
  organismo: string | null;
  /** Monto estimado publicado, con IVA. */
  presupuesto: number | null;
  moneda: string;
};

function porcentaje(v: number): string {
  return `${Math.round(v * 100)} %`;
}

/** Barra comparada contra el promedio del mercado, como la de oferente.cl. */
function Comparada({ etiqueta, valor, normal }: { etiqueta: string; valor: number; normal: number | null }) {
  const pct = Math.max(0, Math.min(100, valor * 100));
  return (
    <div className="comparada">
      <div className="comparada-fila">
        <span>{etiqueta}</span>
        <strong>{porcentaje(valor)}</strong>
      </div>
      <div className="barra" role="img" aria-label={`${etiqueta}: ${porcentaje(valor)}${normal === null ? "" : `, normal ${porcentaje(normal)}`}`}>
        <div className="barra-relleno" style={{ width: `${pct}%` }} />
        {normal !== null && <div className="barra-marca" style={{ left: `${Math.max(0, Math.min(100, normal * 100))}%` }} />}
      </div>
      {normal !== null && <p className="nota compacto">normal del mercado: {porcentaje(normal)}</p>}
    </div>
  );
}

export async function ComoSeGana({ producto, organismo, presupuesto, moneda }: Props) {
  if (!hayBase() || (!producto && !organismo)) return null;

  // Una consulta tras otra, nunca `Promise.all`: el pooler en modo transacción
  // deja colgadas sin error las que comparten conexión (ver `db()`).
  let rango = null;
  let organismoCompra = null;
  let mercado: number | null = null;
  try {
    const sql = db();
    if (producto) rango = await rangoDeAdjudicacion(sql, producto, presupuesto);
    if (organismo) organismoCompra = await comoCompra(sql, organismo);
    if (organismoCompra) mercado = await ganaElMasBaratoEnElMercado(sql);
  } catch (error) {
    // Un fallo acá no puede tumbar la ficha: el resto de la página no depende
    // de estos números.
    console.error("Error leyendo la competencia:", error instanceof Error ? error.message : error);
    return null;
  }

  if (!rango && !organismoCompra) return null;

  return (
    <section className="tarjeta tarjeta-competencia">
      <h2>Cómo se gana esta licitación</h2>

      {rango && (
        <>
          <h3>¿A qué precio se adjudica?</h3>
          {rango.desde !== null && rango.hasta !== null ? (
            <p className="rango">
              <strong>
                {formatearMonto(rango.desde, moneda)} a {formatearMonto(rango.hasta, moneda)}
              </strong>
              <span className="nota"> · lo típico es {formatearMonto(rango.tipico!, moneda)}</span>
            </p>
          ) : (
            <p>
              Este producto se adjudica por el <strong>{porcentaje(rango.mediana)}</strong> del presupuesto, pero esta
              licitación no publica monto estimado, así que no se puede traducir a pesos.
            </p>
          )}
          {rango.disperso && (
            <p className="aviso" role="status">
              Ojo: estas licitaciones se adjudicaron a precios muy distintos entre sí, del {porcentaje(rango.p25)} al{" "}
              {porcentaje(rango.p75)} del presupuesto. El rango es real, pero tan ancho que no sirve para decidir un
              precio; sirve para saber que acá el presupuesto publicado dice poco.
            </p>
          )}
          <p className="nota">
            Es el rango intercuartil de lo adjudicado sobre el presupuesto ({porcentaje(rango.p25)} a{" "}
            {porcentaje(rango.p75)}), medido en <strong>{rango.n.toLocaleString("es-CL")}</strong> licitaciones ya
            adjudicadas de este mismo producto. No es cuánto ofertar: es cuánto suele terminar pagando el Estado, que
            es el dato que existe. Lo que ofertaron los que perdieron no se puede comparar entre licitaciones, porque
            la fuente publica precios unitarios sin la cantidad.
          </p>
        </>
      )}

      {organismoCompra && (
        <>
          <h3>¿Cómo compra este organismo?</h3>
          <p className="nota">
            {organismoCompra.licitaciones.toLocaleString("es-CL")} licitaciones suyas, solo de meses ya cerrados
            (hace {MESES_MADUROS} meses o más).
          </p>
          {organismoCompra.ganaElMasBarato !== null && (
            <Comparada etiqueta="Gana la oferta más barata" valor={organismoCompra.ganaElMasBarato} normal={mercado} />
          )}
          {organismoCompra.pagaElPresupuesto !== null && (
            <Comparada etiqueta="Adjudica, del presupuesto" valor={organismoCompra.pagaElPresupuesto} normal={null} />
          )}
          {organismoCompra.sinAdjudicar !== null && (
            <Comparada etiqueta="Termina sin adjudicar" valor={organismoCompra.sinAdjudicar} normal={null} />
          )}
          {organismoCompra.oferentesTipicos !== null && (
            <p className="dato-suelto">
              Suelen ofertar <strong>{organismoCompra.oferentesTipicos.toFixed(1).replace(".", ",")}</strong> empresas
              por licitación.
            </p>
          )}
          {organismoCompra.ganaElMasBarato !== null && organismoCompra.conCompetencia < organismoCompra.licitaciones && (
            <p className="nota compacto">
              "Gana la más barata" se mide en las {organismoCompra.conCompetencia.toLocaleString("es-CL")} licitaciones
              con dos o más ofertas comparables: solo se comparan las que cubren las mismas líneas, porque quien ofertó
              a menos productos suma menos sin ser más barato.
            </p>
          )}
        </>
      )}

      <p className="nota compacto">
        Los meses recientes no entran en estos números: una licitación sin adjudicar en noviembre casi siempre está
        esperando, no desierta. Contarla diría que el organismo deja desierto tres de cada cuatro.
      </p>
    </section>
  );
}
