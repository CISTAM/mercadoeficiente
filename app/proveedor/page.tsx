// Entrada a la historia de un proveedor: se escribe un RUT y se va a su ficha.
//
// El RUT se valida acá y la navegación es un `redirect`, no un enlace armado en
// el cliente: así la URL final es siempre `/proveedor/12345678-9` canónico, y un
// RUT mal tecleado no genera una página 404 indexable por cada error.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Anuncios } from "@/components/Anuncios";
import { normalizarRut } from "@/lib/perfil";

export const metadata: Metadata = {
  title: "Historial de un proveedor del Estado",
  description:
    "Qué licitó una empresa, cuáles ganó, contra quién perdió y a qué precio. Con el RUT basta: no hace falta cuenta.",
  alternates: { canonical: "/proveedor" },
};

type Props = { searchParams: Promise<{ rut?: string }> };

export default async function Proveedores(props: Props) {
  const crudo = (await props.searchParams).rut?.trim() ?? "";
  const rut = crudo ? normalizarRut(crudo) : null;
  if (rut) redirect(`/proveedor/${rut}`);

  return (
    <>
      <nav className="migas" aria-label="Ruta">
        <Link href="/">Buscador</Link> › Proveedores
      </nav>
      <h1>Historial de un proveedor</h1>
      <p className="intro">
        Escribe el RUT de una empresa y verás todo lo que ofertó: qué ganó, qué perdió, contra quién y a qué precio.
        Funciona con cualquier RUT que haya ofertado, incluido el tuyo. No hace falta cuenta.
      </p>

      <section className="tarjeta tarjeta-busqueda" aria-labelledby="titulo-buscar-rut">
        <h2 id="titulo-buscar-rut">Buscar por RUT</h2>
        <form className="buscador" method="get" action="/proveedor" role="search">
          <div className="campo campo-q">
            <label htmlFor="rut">RUT de la empresa</label>
            <input
              id="rut"
              name="rut"
              type="search"
              defaultValue={crudo}
              placeholder="Ej: 76.835.116-3"
              maxLength={13}
              autoComplete="off"
              aria-describedby={crudo && !rut ? "error-rut" : undefined}
            />
          </div>
          <div className="campo campo-boton">
            <button type="submit" className="boton">Ver su historial</button>
          </div>
        </form>
        {crudo && !rut && (
          <p className="aviso-error" role="alert" id="error-rut">
            &quot;{crudo}&quot; no es un RUT válido. Revisa el dígito verificador; los puntos y el guion dan lo mismo.
          </p>
        )}
      </section>

      <section className="tarjeta">
        <h2>Qué vas a ver</h2>
        <ul className="lista-puntos">
          <li>
            <strong>Cuántas ofertó y cuántas ganó</strong>, y cuánto se le adjudicó en total.
          </li>
          <li>
            <strong>Si perdió siendo el más barato.</strong> De cada licitación perdida se compara su oferta con la del
            ganador, cuando las dos cubren el mismo número de líneas y son comparables.
          </li>
          <li>
            <strong>Quién le gana más seguido</strong> y en qué organismos compite.
          </li>
          <li>
            <strong>Licitación por licitación</strong>, con el nombre y el monto de quien ganó cada una.
          </li>
        </ul>
        <p className="nota compacto">
          El RUT de quien oferta en Mercado Público es un dato público: va en el acta de apertura de cada licitación.
          Acá no se guarda ninguna búsqueda ni hace falta identificarse.
        </p>
      </section>
      <Anuncios />
    </>
  );
}
