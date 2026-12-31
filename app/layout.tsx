import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ADSENSE } from "@/components/Anuncios";
import { BloqueoMenu } from "@/components/BloqueoMenu";
import { BotonTema } from "@/components/BotonTema";
import { CORREO_CONTACTO, URL_SITIO } from "@/lib/sitio";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(URL_SITIO),
  title: { default: "Mercado Eficiente · Licitaciones públicas de Chile gratis", template: "%s · Mercado Eficiente" },
  description:
    "Busca licitaciones públicas de Chile por palabra, región y rubro. Gratis y sin registro, con datos de Mercado Público (ChileCompra).",
  keywords: ["Mercado Público", "licitaciones", "ChileCompra", "compras públicas", "Chile"],
  authors: [{ name: "Dann LeBeau" }],
  icons: { icon: "/img/logo.png" },
  other: { "google-adsense-account": ADSENSE },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0c120f" },
  ],
};

// Aplica el tema guardado antes de pintar (ver components/BotonTema.tsx).
const scriptTema = `try{var t=localStorage.getItem("tema");if(t==="claro")document.documentElement.dataset.theme="light";else if(t==="oscuro")document.documentElement.dataset.theme="dark"}catch(e){}`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-CL" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: scriptTema }} />
        {/* El script de AdSense NO va aquí: lo monta cada página con contenido
            (ver components/Anuncios.tsx), porque en el layout también cargaría
            en el 404, en la página de error y en /mi-lista mientras carga. */}
      </head>
      <body>
        <BloqueoMenu />
        <a className="salto-contenido" href="#contenido">Saltar al contenido</a>
        <header className="cabecera">
          <div className="contenedor">
            <Link href="/" className="marca">
              <img src="/img/logo.png" alt="" width={40} height={40} />
              <span>
                <span className="marca-titulo">Mercado Eficiente</span>
                <span className="marca-sub">by Geopolis</span>
              </span>
            </Link>
            <nav aria-label="Principal">
              <Link href="/mi-lista">Mi lista</Link>
              <Link href="/organismo">Organismos</Link>
              <Link href="/rubro">Rubros</Link>
              <Link href="/acerca-de">Acerca de</Link>
              <BotonTema />
            </nav>
          </div>
        </header>
        <main id="contenido" className="contenedor">{children}</main>
        <footer className="pie">
          <div className="contenedor">
            <a href="https://www.geopolis.cl" target="_blank" rel="noopener">
              <img src="/img/dann-lebeau.png" alt="Geopolis" width={56} height={56} />
            </a>
            <p>
              Elaborado por Dann LeBeau · Mercado Eficiente by{" "}
              <a href="https://www.geopolis.cl" target="_blank" rel="noopener">Geopolis</a>
            </p>
            <p>
              Datos: Dirección ChileCompra (API pública de Mercado Público). Proyecto independiente, sin relación oficial con ChileCompra.
            </p>
            <p>
              © 2026 · <Link href="/acerca-de">Acerca de</Link> · <Link href="/privacidad">Política de Privacidad</Link> ·{" "}
              <a href={`mailto:${CORREO_CONTACTO}`}>{CORREO_CONTACTO}</a> ·{" "}
              <a href="https://github.com/dannlebeau" target="_blank" rel="noopener">GitHub</a>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
