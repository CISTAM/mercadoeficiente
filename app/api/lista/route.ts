// GET /api/lista — "Mi lista de hoy" (Fase 7, paso 3).
//
// La réplica sin cuenta de `GET /api/v1/company/opportunities` de oferente.cl:
// el perfil del proveedor llega en la consulta en vez de salir de una sesión,
// así que no hay usuarios, ni contraseñas, ni nada que filtrar.
//
// Dos reglas que este archivo tiene que respetar sí o sí:
//
//  1. **El RUT no se registra.** Llega en la cabecera `X-Rut-Proveedor`, no en
//     la URL, porque la plataforma anota la ruta completa con su cadena de
//     consulta antes de que corra código nuestro (ver `aParametros` en
//     lib/perfil.ts). Acá no se escribe en ningún log, ni siquiera al fallar.
//  2. **Las consultas van una tras otra**, nunca con `Promise.all`: ver el
//     comentario de `db()` en lib/db.ts sobre el pooler de transacciones.
import { NextResponse } from "next/server";
import { winRateDeProveedor } from "@/lib/agregadosLicitaciones";
import { db, hayBase } from "@/lib/db";
import { armarLista, filtrosDeLista } from "@/lib/lista";
import { CABECERA_RUT, desdeParametros, normalizarRut } from "@/lib/perfil";
import { URL_SITIO } from "@/lib/sitio";

// Depende del perfil de quien pregunta: no se cachea ni se prerenderiza.
export const dynamic = "force-dynamic";

/** Nunca se guarda en caché compartida: la respuesta es de una sola persona. */
const SIN_CACHE = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const parametros = new URL(req.url).searchParams;

  const { filtros, errores } = filtrosDeLista(parametros);
  if (errores.length > 0) {
    // 422 y no 500: el parámetro se entendió como parámetro, pero su valor no
    // es de los que existen. La respuesta dice cuál y qué se esperaba.
    return NextResponse.json(
      { error: "Hay parámetros que no se entienden.", detalles: errores },
      { status: 422, headers: SIN_CACHE },
    );
  }

  const cabecera = req.headers.get(CABECERA_RUT.toLowerCase());
  const rut = cabecera ? normalizarRut(cabecera) : null;
  const { perfil, avisos } = desdeParametros(parametros, rut);
  if (parametros.has("rut")) {
    avisos.push(`El RUT no se lee desde la URL, para que no quede en los registros. Va en la cabecera ${CABECERA_RUT}.`);
  }
  if (cabecera && !rut) avisos.push("El RUT de la cabecera no es válido, así que no se usó.");

  if (!hayBase()) {
    return NextResponse.json({ error: "La base no está disponible." }, { status: 503, headers: SIN_CACHE });
  }

  try {
    const lista = await armarLista(db(), perfil, filtros, URL_SITIO);
    lista.avisos.unshift(...avisos);
    // El historial va después de la lista, nunca en paralelo con ella.
    if (perfil.rut) {
      try {
        lista.historial = await winRateDeProveedor(db(), perfil.rut);
      } catch {
        // El historial es un extra: la lista sale igual sin él. El error no se
        // registra porque su mensaje podría traer el RUT de la consulta.
        lista.avisos.push("No se pudo leer tu historial de ofertas.");
      }
    }
    return NextResponse.json(lista, { headers: SIN_CACHE });
  } catch (error) {
    // Solo el mensaje, nunca la consulta: la consulta lleva el perfil.
    console.error("Error armando la lista:", error instanceof Error ? error.message : "desconocido");
    return NextResponse.json({ error: "No se pudo armar la lista." }, { status: 502, headers: SIN_CACHE });
  }
}
