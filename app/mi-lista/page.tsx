// "Mi lista de hoy" (Fase 7, paso 4): la pantalla del panel personalizado.
//
// El cascarón es del servidor —el texto que explica qué es esto, y las regiones
// y rubros que llenan los selectores— y la lista en sí la pide el navegador con
// el perfil que guarda, porque el perfil nunca pasa por una base nuestra.
import type { Metadata } from "next";
import Link from "next/link";
import { MiLista } from "@/components/MiLista";
import { db, hayBase } from "@/lib/db";
import { opcionesDePerfil } from "@/lib/lista";

// El cascarón se prerenderiza y se refresca cada hora: lo único que sale de la
// base son las regiones y los rubros de los selectores, que casi no cambian.
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Mi lista de hoy · qué licitaciones y compras ágiles te sirven",
  description:
    "Dice qué licitaciones y Compras Ágiles de Mercado Público te sirven según lo que vendes, con un calce que muestra de dónde sale cada punto. Gratis, sin registro y sin cuenta.",
  alternates: { canonical: "/mi-lista" },
};

export default async function Pagina() {
  let opciones: Awaited<ReturnType<typeof opcionesDePerfil>> = { regiones: [], rubros: [] };
  if (hayBase()) {
    try {
      opciones = await opcionesDePerfil(db());
    } catch (error) {
      // Sin selectores la pantalla sirve igual: las palabras son lo que manda.
      console.error("Error leyendo las opciones del perfil:", error instanceof Error ? error.message : error);
    }
  }

  return (
    <>
      <section className="hero">
        <p className="hero-marca">Sin cuenta y sin registro</p>
        <h1>Mi lista de hoy</h1>
        <p className="intro">
          Di qué vendes y esta página te dice qué licitaciones y qué Compras Ágiles te sirven hoy, ordenadas por
          cuánto calzan contigo. El calce se puede abrir: muestra qué sumó y qué restó, punto por punto. Tu perfil se
          guarda en este navegador, no en un servidor nuestro.
        </p>
      </section>

      <MiLista regiones={opciones.regiones} rubros={opciones.rubros} />

      <section className="tarjeta seccion-aparte">
        <h2>Cómo se calcula el calce</h2>
        <p>
          El calce va de 0 a 100 y se arma sumando cuatro partes, más las exigencias, que solo descuentan. No hay
          modelo oculto: cada parte dice en palabras por qué dio lo que dio, y lo puedes ver en cada compra.
        </p>
        <ul>
          <li>
            <strong>Producto (hasta 45):</strong> cuántas de tus palabras aparecen en la compra. Calzan como palabra
            entera, así que "obra" no cuenta por "maniobra", y las tildes no importan.
          </li>
          <li>
            <strong>Rubro (hasta 20):</strong> si la compra es de alguno de los rubros que elegiste.
          </li>
          <li>
            <strong>Territorio (hasta 20):</strong> si es en tu región o en una a la que despachas.
          </li>
          <li>
            <strong>Monto (hasta 15):</strong> si pasa el mínimo que te interesa.
          </li>
          <li>
            <strong>Exigencias (hasta −25):</strong> descuenta cuando la compra pide visita a terreno, muestras o
            experiencia previa, porque encarecen ofertar.
          </li>
        </ul>
        <p>
          Cuando el dato nos falta a nosotros —una compra sin región, sin monto publicado o sin sus productos cargados
          todavía— esa parte entrega la mitad y lo dice, en vez de castigar a la compra por un hueco nuestro.
        </p>
        <h3>Licitaciones y Compras Ágiles en la misma lista</h3>
        <p>
          Las dos entran, y cada fila dice cuál es cuál, porque no son la misma cosa con otro nombre. Una licitación
          recibe ofertas, dura semanas o meses y publica un <strong>monto estimado</strong>: lo que el organismo calcula
          que costará. Una Compra Ágil recibe cotizaciones, se resuelve en días y publica un{" "}
          <strong>tope disponible</strong>: hasta cuánto puede gastar, que casi siempre es más de lo que termina
          gastando. Por eso en una compra ágil la fila dice "Hasta" y no "Monto".
        </p>
        <ul>
          <li>
            <strong>Cotizaciones en vez de competencia esperada:</strong> de una compra ágil abierta sabemos cuántas
            cotizaciones lleva de verdad, así que se muestra ese número en vez de una expectativa histórica. Cero
            cotizaciones a dos días del cierre es información.
          </li>
          <li>
            <strong>Segundo llamado:</strong> cuando el primero cierra sin cotizaciones suficientes, el organismo abre
            uno nuevo. La fila lo marca, porque es de las mejores oportunidades que aparecen.
          </li>
          <li>
            <strong>Sin monto esperado ni historial:</strong> esos números se calculan por código de organismo y la API
            de Compra Ágil entrega el RUT, que es otro identificador. Mientras no se puedan cruzar, no se inventan.
          </li>
        </ul>
        <h3>"Las que más convienen"</h3>
        <p>
          Es el único orden que mezcla señales, así que se declara aquí: <strong>calce × monto esperado ÷ oferentes
          esperados</strong>. Un calce alto en una compra chica donde compiten veinte no conviene más que un calce
          medio en una grande donde compiten tres. El monto esperado y la competencia salen de lo que ese organismo ha
          adjudicado en esos productos, según los{" "}
          <a href="https://datos.gob.cl/dataset/licitaciones-y-ordenes-de-compra" target="_blank" rel="noopener">
            Datos Abiertos de ChileCompra
          </a>
          , y no se publican cuando hay menos de 5 ofertas detrás.
        </p>
        <h3>Qué se guarda y qué no</h3>
        <ul>
          <li>
            Tu perfil y tus marcas viven en este navegador. Si lo limpias, se van: para no perderlos, exporta el
            archivo. Ese archivo es también la única forma de llevarte el RUT a otro equipo, porque el enlace no lo
            lleva. Al importar uno se te muestra qué trae y qué vas a reemplazar antes de tocar nada.
          </li>
          <li>
            Cada consulta manda al servidor qué vendes, para poder responder; no se guarda nada y no hay cuenta a la
            que atarlo.
          </li>
          <li>
            Tu RUT, si lo pones, no viaja en la dirección de la página: va en una cabecera de la consulta, para que no
            quede escrito en ningún registro. Solo se usa para contar cuántas licitaciones ofertaste y cuántas ganaste.
          </li>
        </ul>
        <p className="compacto">
          ¿Prefieres buscar a mano? Está el <Link href="/">buscador</Link>, el{" "}
          <Link href="/organismo">directorio de organismos</Link> y los <Link href="/rubro">rubros</Link>.
        </p>
      </section>
    </>
  );
}
