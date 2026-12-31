// La historia de un proveedor (Fase 7, paso 7): qué ofertó, qué perdió, contra
// quién y a qué precio. Es el equivalente a `history`, `versus` y `competitors`
// de oferente.cl, con dos diferencias: acá no hace falta cuenta, y cada número
// dice sobre cuántas licitaciones está medido.
//
// El dato central es "perdió siendo el más barato", que `lib/proveedor.ts` ya
// calcula comparando solo ofertas con el mismo número de líneas. La página NO
// lo presenta como irregularidad: una licitación pondera criterios además del
// precio y es legal que gane una oferta más cara con mejor evaluación técnica.
// Lo que la página hace es dar el número al lado de la referencia del mercado,
// que es lo que permite ver si un caso se sale de lo normal.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Anuncios } from "@/components/Anuncios";
import { ganaElMasBaratoEnElMercado } from "@/lib/competencia";
import { db, hayBase } from "@/lib/db";
import { nombresDeOrganismos } from "@/lib/directorio";
import { formatearMonto } from "@/lib/montos";
import { normalizarRut } from "@/lib/perfil";
import {
  competidoresDeProveedor,
  comprasAgilesGanadas,
  historialDeProveedor,
  organismosDeProveedor,
  resumenCompraAgil,
  resumenDeProveedor,
  type Competidor,
  type CompraAgilGanada,
  type LicitacionDelProveedor,
  type OrganismoDelProveedor,
  type ResumenProveedor,
} from "@/lib/proveedor";

export const revalidate = 3600;

type Props = { params: Promise<{ rut: string }> };

type Datos = {
  resumen: ResumenProveedor;
  historial: LicitacionDelProveedor[];
  competidores: Competidor[];
  organismos: OrganismoDelProveedor[];
  nombres: Map<string, string>;
  mercado: number | null;
  agiles: CompraAgilGanada[];
  resumenAgil: { ganadas: number; monto: number };
};

async function rutDe(props: Props): Promise<string | null> {
  return normalizarRut(decodeURIComponent((await props.params).rut));
}

/** `null` si el RUT no existe, no ofertó nunca o la base no responde. */
async function datos(rut: string): Promise<Datos | null> {
  if (!hayBase()) return null;
  try {
    const sql = db();
    // Una tras otra, nunca con Promise.all: ver `db()` en lib/db.ts.
    const resumen = await resumenDeProveedor(sql, rut);
    // Las Compras Ágiles ganadas van en su propia tabla y no en `ofertas`: un
    // proveedor puede no haber ofertado NUNCA a una licitación y aun así tener
    // ventas al Estado. Si se pidiera `ofertadas > 0` para mostrar la ficha, esa
    // gente vería un 404 teniendo historial.
    let agiles: CompraAgilGanada[] = [];
    let resumenAgil = { ganadas: 0, monto: 0 };
    try {
      resumenAgil = await resumenCompraAgil(sql, rut);
      if (resumenAgil.ganadas > 0) agiles = await comprasAgilesGanadas(sql, rut);
    } catch (error) {
      // En su propio try: con la migración 010 sin aplicar, la tabla no existe
      // y eso no puede tumbar la ficha. Es el mismo error que ya costó un 404
      // con `organismos`.
      console.error("Error leyendo las compras ágiles:", error instanceof Error ? error.message : error);
    }
    if (resumen.ofertadas === 0 && resumenAgil.ganadas === 0) return null;
    const historial = await historialDeProveedor(sql, rut);
    const competidores = await competidoresDeProveedor(sql, rut);
    const organismos = await organismosDeProveedor(sql, rut);
    const codigos = [
      ...historial.map((l) => l.organismo).filter((o): o is string => o !== null),
      ...organismos.map((o) => o.organismo),
      // Los de las Compras Ágiles también: sin esto su tabla mostraba
      // "Organismo 115302" mientras la de licitaciones, al lado, decía el
      // nombre. Visto en producción, no en las pruebas.
      ...agiles.map((c) => c.organismo).filter((o): o is string => o !== null),
    ];
    // En su propio try: el nombre del organismo es cosmético —la interfaz
    // muestra el código como respaldo— y no puede tumbar la ficha. Verificado
    // en pantalla: sin esto, un despliegue anterior a la migración 009 devuelve
    // 404 en toda la página porque la tabla `organismos` todavía no existe.
    let nombres = new Map<string, string>();
    try {
      nombres = await nombresDeOrganismos(sql, codigos);
    } catch (error) {
      console.error("Error resolviendo nombres de organismo:", error instanceof Error ? error.message : error);
    }
    // La referencia del mercado es cara de calcular y no vale tumbar la ficha
    // por ella: si falla, el bloque de precio se muestra sin comparación.
    let mercado: number | null = null;
    try {
      mercado = await ganaElMasBaratoEnElMercado(sql);
    } catch (error) {
      console.error("Error midiendo el mercado:", error instanceof Error ? error.message : error);
    }
    return { resumen, historial, competidores, organismos, nombres, mercado, agiles, resumenAgil };
  } catch (error) {
    console.error("Error leyendo el proveedor:", error instanceof Error ? error.message : error);
    return null;
  }
}

function titulo(r: ResumenProveedor): string {
  return r.nombre ?? `Proveedor ${r.rut}`;
}

function porcentaje(parte: number, total: number): string {
  if (total === 0) return "0 %";
  return `${Math.round((parte / total) * 100)} %`;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const rut = await rutDe(props);
  if (!rut) return { title: "Proveedor del Estado", robots: { index: false } };
  const d = await datos(rut);
  if (!d) return { title: `Proveedor ${rut}`, robots: { index: false } };
  const n = titulo(d.resumen);
  return {
    title: `${n}: qué licitó y qué ganó`,
    description: `${n} (${rut}) ofertó en ${d.resumen.ofertadas} licitaciones de Mercado Público y ganó ${d.resumen.ganadas}${d.resumenAgil.ganadas > 0 ? `, más ${d.resumenAgil.ganadas} Compras Ágiles` : ""}. Contra quién perdió y a qué precio.`,
    alternates: { canonical: `/proveedor/${rut}` },
  };
}

export default async function PaginaProveedor(props: Props) {
  const rut = await rutDe(props);
  if (!rut) notFound();
  const d = await datos(rut);
  if (!d) notFound();
  const { resumen: r, historial, competidores, organismos, nombres, mercado, agiles, resumenAgil } = d;
  const nombreOrganismo = (codigo: string) => nombres.get(codigo) ?? `Organismo ${codigo}`;
  const perdidas = r.ofertadas - r.ganadas;

  return (
    <article>
      <nav className="migas" aria-label="Ruta">
        <Link href="/">Buscador</Link> › <Link href="/proveedor">Proveedores</Link> › {titulo(r)}
      </nav>
      <h1>{titulo(r)}</h1>
      <p className="meta meta-ficha">
        <span>RUT {r.rut}</span>
        <span className="etiqueta">{r.ofertadas.toLocaleString("es-CL")} ofertas a licitaciones</span>
        <span>{r.ganadas.toLocaleString("es-CL")} licitaciones ganadas</span>
        {resumenAgil.ganadas > 0 && (
          <span>{resumenAgil.ganadas.toLocaleString("es-CL")} Compras Ágiles ganadas</span>
        )}
      </p>

      <section className="tarjeta">
        <h2>Resumen</h2>
        <dl className="datos">
          <dt>Licitaciones en que ofertó</dt>
          <dd>{r.ofertadas.toLocaleString("es-CL")}</dd>
          <dt>Licitaciones ganadas</dt>
          <dd>
            {r.ganadas.toLocaleString("es-CL")}
            {r.tasa !== null && <> ({Math.round(r.tasa * 100)} %)</>}
          </dd>
          <dt>Adjudicado en licitaciones</dt>
          <dd>{formatearMonto(r.adjudicado)}</dd>
          {resumenAgil.ganadas > 0 && (
            <>
              <dt>Compras Ágiles ganadas</dt>
              <dd>{resumenAgil.ganadas.toLocaleString("es-CL")}</dd>
              <dt>Vendido por Compra Ágil</dt>
              <dd>{formatearMonto(resumenAgil.monto)}</dd>
            </>
          )}
        </dl>
        <p className="nota compacto">
          Cuenta lo cargado en esta plataforma, no toda la historia del proveedor. Son dos caminos distintos para
          venderle al Estado y van por separado: una licitación se gana compitiendo con ofertas que se pueden comparar,
          y en una Compra Ágil la fuente solo publica la orden del que ganó. El monto vendido no suma las órdenes
          canceladas.
        </p>
      </section>

      {r.comparables > 0 && (
        <section className="tarjeta tarjeta-competencia" aria-labelledby="titulo-precio">
          <h2 id="titulo-precio">Cuando perdió, ¿fue por precio?</h2>
          <p className="nota">
            De las {perdidas.toLocaleString("es-CL")} que perdió, en {r.comparables.toLocaleString("es-CL")} se puede
            comparar el precio con el del ganador, porque las dos ofertas cubren el mismo número de líneas.
          </p>
          <div className="comparada">
            <div className="comparada-fila">
              <span>Ofertó más barato y perdió igual</span>
              <strong>
                {r.masBaratoYPerdio.toLocaleString("es-CL")} ({porcentaje(r.masBaratoYPerdio, r.comparables)})
              </strong>
            </div>
            <div className="barra" role="img" aria-label={`${r.masBaratoYPerdio} de ${r.comparables} licitaciones perdidas con una oferta más barata que la del ganador`}>
              <div className="barra-relleno" style={{ width: porcentaje(r.masBaratoYPerdio, r.comparables) }} />
            </div>
            <div className="comparada-fila">
              <span>Mismo precio que el ganador</span>
              <strong>{r.mismoPrecioYPerdio.toLocaleString("es-CL")}</strong>
            </div>
            <div className="comparada-fila">
              <span>Ofertó más caro</span>
              <strong>{r.masCaro.toLocaleString("es-CL")}</strong>
            </div>
          </div>
          {mercado !== null && (
            <p className="dato-suelto">
              Para comparar: en el conjunto de Mercado Público, la oferta más barata gana el{" "}
              <strong>{Math.round(mercado * 100)} %</strong> de las licitaciones con más de un oferente.
            </p>
          )}
          <p className="nota">
            Perder siendo el más barato no es por sí solo una irregularidad: las bases ponderan además calidad técnica,
            experiencia y plazos, y es legítimo que gane una oferta más cara con mejor evaluación. Este dato no
            distingue esos casos de los que no tienen justificación. Para saberlo hay que leer el acta de evaluación de
            la licitación, que está en su ficha de Mercado Público.
          </p>
        </section>
      )}

      {competidores.length > 0 && (
        <section className="seccion-aparte" aria-labelledby="titulo-rivales">
          <h2 id="titulo-rivales">Quién le gana más seguido</h2>
          <div className="tabla-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Competidor</th>
                  <th scope="col">Licitaciones que le ganó</th>
                  <th scope="col">De esas, ofertando más caro</th>
                </tr>
              </thead>
              <tbody>
                {competidores.map((c) => (
                  <tr key={c.rut}>
                    <td>
                      <Link href={`/proveedor/${c.rut}`}>{c.nombre ?? c.rut}</Link>
                      {c.nombre && <div className="nota">{c.rut}</div>}
                    </td>
                    <td>{c.veces.toLocaleString("es-CL")}</td>
                    <td>{c.vecesSiendoMasCaro.toLocaleString("es-CL")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="nota compacto">
            La última columna cuenta las veces que el ganador había ofertado un precio mayor, entre ofertas comparables.
          </p>
        </section>
      )}

      {organismos.length > 0 && (
        <section className="seccion-aparte" aria-labelledby="titulo-organismos">
          <h2 id="titulo-organismos">Dónde compite</h2>
          <div className="tabla-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Organismo</th>
                  <th scope="col">Ofertadas</th>
                  <th scope="col">Ganadas</th>
                </tr>
              </thead>
              <tbody>
                {organismos.map((o) => (
                  <tr key={o.organismo}>
                    <td>
                      <Link href={`/organismo/${encodeURIComponent(o.organismo)}`}>{nombreOrganismo(o.organismo)}</Link>
                    </td>
                    <td>{o.ofertadas.toLocaleString("es-CL")}</td>
                    <td>{o.ganadas.toLocaleString("es-CL")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {agiles.length > 0 && (
        <section className="seccion-aparte" aria-labelledby="titulo-agiles">
          <h2 id="titulo-agiles">Compras Ágiles que ganó</h2>
          <div className="tabla-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Orden de compra</th>
                  <th scope="col">Mes</th>
                  <th scope="col">Organismo</th>
                  <th scope="col">Qué</th>
                  <th scope="col">Monto</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {agiles.map((c) => (
                  <tr key={c.codigoOrden}>
                    <td>
                      {c.codigoOrden}
                      {c.cotizacion && <div className="nota">Cotización {c.cotizacion}</div>}
                    </td>
                    <td>
                      {String(c.mes).padStart(2, "0")}/{c.anio}
                    </td>
                    <td>
                      {c.organismo ? (
                        <Link href={`/organismo/${encodeURIComponent(c.organismo)}`}>{nombreOrganismo(c.organismo)}</Link>
                      ) : (
                        "Sin informar"
                      )}
                    </td>
                    <td>{c.nombre ?? "Sin nombre"}</td>
                    <td>
                      {formatearMonto(c.monto)}
                      {c.aproximado && <div className="nota">aproximado</div>}
                    </td>
                    <td>{c.estado ?? "Sin informar"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="nota compacto">
            Acá no hay con quién comparar el precio: en una Compra Ágil la fuente publica la orden del que ganó, no las
            cotizaciones que perdieron. El monto es el total de la orden, con cantidades incluidas, a diferencia de las
            licitaciones de más abajo, donde la fuente solo entrega precios por unidad.
          </p>
        </section>
      )}

      {historial.length > 0 && (
      <section className="seccion-aparte" aria-labelledby="titulo-historial">
        <h2 id="titulo-historial">Licitación por licitación</h2>
        <div className="tabla-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Licitación</th>
                <th scope="col">Mes</th>
                <th scope="col">Organismo</th>
                <th scope="col">Su oferta</th>
                <th scope="col">Resultado</th>
                <th scope="col">Quién ganó</th>
              </tr>
            </thead>
            <tbody>
              {historial.map((l) => (
                <tr key={l.codigo}>
                  <td>
                    <Link href={`/licitacion/${encodeURIComponent(l.codigo)}`}>{l.codigo}</Link>
                    <div className="nota">{l.oferentes.toLocaleString("es-CL")} oferentes</div>
                  </td>
                  <td>
                    {String(l.mes).padStart(2, "0")}/{l.anio}
                  </td>
                  <td>
                    {l.organismo ? (
                      <Link href={`/organismo/${encodeURIComponent(l.organismo)}`}>{nombreOrganismo(l.organismo)}</Link>
                    ) : (
                      "Sin informar"
                    )}
                  </td>
                  <td>
                    {formatearMonto(l.monto)}
                    <div className="nota">
                      {l.lineas === 1 ? "1 línea" : `${l.lineas} líneas`}
                      {l.aproximados > 0 && " · aproximado"}
                    </div>
                  </td>
                  <td>
                    {l.gano ? (
                      <span className="etiqueta">Ganó {formatearMonto(l.adjudicado)}</span>
                    ) : (
                      <span>Perdió</span>
                    )}
                  </td>
                  <td>
                    {l.ganadorRut ? (
                      <>
                        <Link href={`/proveedor/${l.ganadorRut}`}>{l.ganadorNombre ?? l.ganadorRut}</Link>
                        {l.ganadorMonto !== null && (
                          <div className="nota">
                            {formatearMonto(l.ganadorMonto)}
                            {l.ganadorLineas !== null && l.ganadorLineas !== l.lineas && " · no comparable"}
                          </div>
                        )}
                      </>
                    ) : (
                      "Sin adjudicar"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="nota compacto">
          &quot;Su oferta&quot; es la suma de los precios unitarios de las líneas en que ofertó, no el total del
          contrato: la fuente no publica la cantidad por línea. Sirve para comparar entre oferentes de la misma
          licitación, que es para lo que se usa acá. Una licitación puede tener varios adjudicados, uno por línea; en
          &quot;quién ganó&quot; se muestra el de menor monto, que es el rival más directo.
        </p>
      </section>
      )}

      <p className="nota seccion-aparte">
        Fuente: Datos Abiertos de la Dirección ChileCompra. El RUT de quien oferta es público: va en el acta de apertura
        de cada licitación.
      </p>
      <Anuncios />
    </article>
  );
}
