// Obtiene el detalle de una licitación: primero desde la base y, si no está,
// en vivo desde la API (con caché de Next.js para no gastar cuota).
//
// La API de Mercado Público se demora o se cae de a ratos. Antes, cuando eso
// pasaba se caía la ficha entera y el visitante veía "Algo falló al cargar la
// página", aunque la base tuviera esa licitación guardada del listado con el
// organismo, la región, el monto y la fecha de cierre. Perder la ficha por no
// tener los campos que solo trae el detalle (preguntas, bases, acta) es peor
// que mostrarla incompleta, así que ahora se arma con lo que hay en la base y
// la pantalla avisa qué falta. Solo se lanza el error cuando no hay nada.
import { cache } from "react";
import { itemsGuardados, obtenerLicitacion, type ItemGuardado, type LicitacionGuardada } from "./busqueda.ts";
import { db, hayBase } from "./db.ts";
import { consultarLicitaciones, type ItemApi, type LicitacionApi } from "./mercadoPublico.ts";

export const PATRON_CODIGO = /^\d{1,7}-\d{1,5}-[A-Za-z0-9]{2,8}$/;

/**
 * De dónde salió la ficha:
 * - `base`: la respuesta completa de la API, guardada por la ingesta.
 * - `api`: consultada en vivo.
 * - `base-parcial`: armada con las columnas del listado porque no hay detalle
 *   guardado y la API no respondió. Faltan los campos que solo vienen en el
 *   detalle: fechas de preguntas, financiamiento, duración y acta.
 */
export type FuenteFicha = "base" | "api" | "base-parcial";

export type Ficha = { detalle: LicitacionApi; fuente: FuenteFicha; actualizado: Date | null };

const texto = (v: string | null | undefined): string | undefined => {
  const s = v?.trim();
  return s ? s : undefined;
};

const numero = (v: string | number | null | undefined): number | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

// Las fechas de la base son instantes; con la Z al final `fechaMercadoPublico`
// las respeta tal cual, sin volver a interpretarlas como hora de Chile.
const iso = (f: Date | null): string | undefined => f?.toISOString();

function itemDesdeFila(i: ItemGuardado): ItemApi {
  const proveedor = texto(i.proveedor_nombre);
  return {
    Correlativo: i.correlativo,
    CodigoProducto: texto(i.codigo_producto),
    CodigoCategoria: texto(i.codigo_categoria),
    Categoria: texto(i.categoria),
    NombreProducto: texto(i.nombre_producto),
    Descripcion: texto(i.descripcion),
    UnidadMedida: texto(i.unidad),
    Cantidad: numero(i.cantidad),
    Adjudicacion: proveedor
      ? {
          NombreProveedor: proveedor,
          RutProveedor: texto(i.proveedor_rut),
          Cantidad: numero(i.cantidad_adjudicada),
          MontoUnitario: numero(i.monto_unitario),
        }
      : null,
  };
}

/** Arma la forma que espera la pantalla con las columnas del listado. */
export function fichaDesdeFila(fila: LicitacionGuardada, items: ItemGuardado[]): LicitacionApi {
  return {
    CodigoExterno: fila.codigo,
    Nombre: fila.nombre,
    CodigoEstado: fila.codigo_estado ?? undefined,
    Estado: texto(fila.estado),
    Descripcion: texto(fila.descripcion),
    Tipo: texto(fila.tipo),
    Moneda: texto(fila.moneda) ?? "CLP",
    MontoEstimado: numero(fila.monto_estimado),
    Comprador: {
      CodigoOrganismo: texto(fila.organismo_codigo),
      NombreOrganismo: texto(fila.organismo_nombre),
      NombreUnidad: texto(fila.unidad_nombre),
      RutUnidad: texto(fila.rut_unidad),
      RegionUnidad: texto(fila.region),
      ComunaUnidad: texto(fila.comuna),
    },
    Fechas: {
      FechaPublicacion: iso(fila.fecha_publicacion),
      FechaCierre: iso(fila.fecha_cierre),
      FechaAdjudicacion: iso(fila.fecha_adjudicacion),
    },
    Items: { Cantidad: items.length, Listado: items.map(itemDesdeFila) },
  };
}

export const obtenerFicha = cache(async (codigo: string): Promise<Ficha | null> => {
  if (!PATRON_CODIGO.test(codigo)) return null;

  // Lo guardado del listado, para el plan B si la API no responde.
  let guardada: LicitacionGuardada | null = null;
  if (hayBase()) {
    try {
      guardada = await obtenerLicitacion(db(), codigo);
      if (guardada?.detalle) {
        return { detalle: guardada.detalle as LicitacionApi, fuente: "base", actualizado: guardada.actualizado_en };
      }
    } catch (error) {
      console.error("Error leyendo la base:", error instanceof Error ? error.message : error);
    }
  }

  const ticket = process.env.MP_API_TICKET;
  let falloApi: unknown = null;
  if (ticket) {
    try {
      const [detalle] = await consultarLicitaciones(
        { codigo },
        { ticket, init: { next: { revalidate: 900 } } as RequestInit },
      );
      if (detalle) return { detalle, fuente: "api", actualizado: new Date() };
    } catch (error) {
      falloApi = error;
      console.error("Error consultando Mercado Público:", error instanceof Error ? error.message : error);
    }
  }

  // La API no sirvió. Si la licitación está en la base, se muestra con lo que
  // hay: una ficha incompleta sigue siendo útil para decidir si postular.
  if (guardada) {
    let items: ItemGuardado[] = [];
    try {
      items = await itemsGuardados(db(), codigo);
    } catch (error) {
      console.error("Error leyendo los ítems:", error instanceof Error ? error.message : error);
    }
    return { detalle: fichaDesdeFila(guardada, items), fuente: "base-parcial", actualizado: guardada.actualizado_en };
  }

  // Sin base y sin API no hay nada que mostrar: si la API falló es un error
  // nuestro (500); si respondió que no existe, es un 404 (lo decide quien llama).
  if (falloApi) throw new Error("No se pudo consultar Mercado Público");
  return null;
});
