// El dominio canónico del sitio, con el que se arman los `canonical` de cada
// página y las URLs del `sitemap.xml`.
//
// Va SIN `www` porque es lo que Vercel sirve: `www.mercadoeficiente.cl`
// responde 307 al ápice. Con `www` aquí, cada `canonical` y las 5.000 URLs del
// sitemap apuntaban a una redirección. Si algún día `www` pasa a ser el
// dominio principal en Vercel, hay que cambiar esta línea en el mismo momento.
export const URL_SITIO = "https://mercadoeficiente.cl";

/** Contacto público del sitio: va en "Acerca de" y en la política de privacidad. */
export const CORREO_CONTACTO = "contacto@geopolis.cl";
