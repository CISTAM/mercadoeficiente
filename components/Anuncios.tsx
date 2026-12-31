// Carga el script de AdSense (Auto ads) en UNA página de contenido.
//
// Por qué no va en `app/layout.tsx`, que sería más cómodo: ahí carga en TODAS
// las páginas, incluidas `not-found.tsx`, `error.tsx` y `/mi-lista` mientras
// todavía está leyendo el perfil del navegador. Con los Auto ads activados,
// Google coloca anuncios donde encuentra el script, y su política prohíbe
// anuncios en pantallas sin contenido (errores, 404, pantallas de carga). Un
// filtro por ruta no sirve para el 404: su URL es cualquiera.
//
// Así que cada página que sí tiene contenido lo monta a propósito. Si agregas
// una página nueva con contenido, agrégale <Anuncios /> al final.
//
// El `<script async>` lo sube React al <head> por su cuenta; no hace falta
// `next/script`. El id del editor también va en el <meta> del layout, que es
// lo que AdSense usa para verificar el sitio y puede quedarse en todas.
export const ADSENSE = "ca-pub-1842499606253396";

export function Anuncios() {
  return (
    <script
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE}`}
      crossOrigin="anonymous"
    />
  );
}
