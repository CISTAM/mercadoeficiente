import { NextResponse } from "next/server";
import { obtenerCompraAgil } from "@/lib/compraAgil";
import { obtenerFicha, PATRON_CODIGO } from "@/lib/ficha";
import { db, hayBase } from "@/lib/db";
import { armarPanel, competenciaDePanel, panelDeCompraAgil, PATRON_COMPRA_AGIL, preciosDePanel, type Competencia, type PrecioProducto } from "@/lib/panel";
import { PATRON_PRODUCTO } from "@/lib/producto";
import { URL_SITIO } from "@/lib/sitio";

export const revalidate = 900;

// Sin CORS a propósito: la extensión llama desde su service worker con
// host_permissions sobre este dominio, no desde la página de Mercado Público.
export async function GET(_req: Request, ctx: { params: Promise<{ codigo: string }> }) {
  const codigo = decodeURIComponent((await ctx.params).codigo).trim().toUpperCase();
  if (!PATRON_CODIGO.test(codigo)) return NextResponse.json({ error: "Código inválido" }, { status: 400 });

  // Una compra ágil NO es una licitación: otra API, otra tabla. Sin esta rama,
  // `obtenerFicha` consultaba la API de licitaciones, que no conoce estos
  // códigos, y la extensión recibía 502 en toda ficha de Compra Ágil.
  if (PATRON_COMPRA_AGIL.test(codigo)) {
    if (!hayBase()) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    try {
      const ca = await obtenerCompraAgil(db(), codigo);
      if (!ca) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
      return NextResponse.json(panelDeCompraAgil(ca.compra, ca.productos, URL_SITIO), {
        headers: { "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600" },
      });
    } catch (error) {
      console.error("Error leyendo la compra ágil:", error instanceof Error ? error.message : error);
      return NextResponse.json({ error: "No se pudo leer la compra ágil" }, { status: 502 });
    }
  }

  try {
    const ficha = await obtenerFicha(codigo);
    if (!ficha) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    let precios: PrecioProducto[] = [];
    let competencia: Competencia | null = null;
    if (hayBase()) {
      const sql = db();
      try {
        precios = await preciosDePanel(sql, ficha, URL_SITIO);
      } catch (error) {
        // Los precios son un extra: si fallan, el panel sale igual con la ficha.
        console.error("Error leyendo los precios del panel:", error instanceof Error ? error.message : error);
      }
      // El mismo bloque que la ficha del sitio: a qué precio se adjudica el
      // producto y cómo compra el organismo. También es un extra.
      try {
        const d = ficha.detalle;
        const producto =
          (d.Items?.Listado ?? [])
            .map((i) => String(i.CodigoProducto ?? "").trim())
            .find((c) => PATRON_PRODUCTO.test(c)) ?? null;
        const organismo = d.Comprador?.CodigoOrganismo ? String(d.Comprador.CodigoOrganismo) : null;
        const presupuesto = Number(d.MontoEstimado) || null;
        competencia = await competenciaDePanel(sql, producto, organismo, presupuesto);
      } catch (error) {
        console.error("Error leyendo la competencia del panel:", error instanceof Error ? error.message : error);
      }
    }
    return NextResponse.json({ ...armarPanel(codigo, ficha, URL_SITIO, precios), ...(competencia ? { competencia } : {}) }, {
      headers: { "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600" },
    });
  } catch {
    return NextResponse.json({ error: "No se pudo consultar Mercado Público" }, { status: 502 });
  }
}
