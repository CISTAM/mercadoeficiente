import postgres, { type Sql } from "postgres";

export type { Sql };

let conexion: Sql | null = null;

/** `true` si hay base configurada (en local o en un preview puede no haberla). */
export function hayBase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * Conexión compartida. En Vercel se usa el pooler de Supabase (puerto 6543,
 * modo transacción), que no admite sentencias preparadas.
 *
 * Importante: contra ese pooler, las consultas que lanza esta conexión van
 * **una tras otra, nunca con `Promise.all`**. El pooler atiende tantas
 * consultas simultáneas como conexiones tenga el pool y deja esperando para
 * siempre —sin error y sin cerrar— a toda consulta que deba compartir conexión
 * con otra en vuelo. Medido contra la base de producción el 2026-12-27: con
 * cinco consultas a la vez responden `max` y el resto nunca vuelve; las mismas
 * cinco en serie responden en 142 ms cada una. Eso dejaba colgadas la portada
 * y las páginas de organismo y de rubro, que lanzaban cinco a la vez, mientras
 * la ficha de licitación (una o dos) funcionaba.
 */
export function db(): Sql {
  if (conexion) return conexion;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Falta DATABASE_URL");
  conexion = postgres(url, {
    prepare: false,
    max: Number(process.env.DB_MAX_CONEXIONES ?? 3),
    idle_timeout: 20,
    onnotice: () => {},
  });
  return conexion;
}

export async function cerrarDb(): Promise<void> {
  if (conexion) {
    await conexion.end({ timeout: 5 });
    conexion = null;
  }
}
