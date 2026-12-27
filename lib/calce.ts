// El calce entre una compra y el perfil del proveedor (Fase 7, paso 2).
//
// Oferente.cl publica un `fit` de 0 a 100 con sus partes y sus porqués, y esa
// es justo la parte imitable: un número que explica de dónde salió. Acá el
// cálculo es puro —sin base de datos y sin red—, para que se pueda probar con
// casos escritos a mano y para que cada número sea auditable en pantalla.
//
// Regla de la casa: nada de modelos opacos. Si el calce dice 72, se tiene que
// poder ver qué sumó y qué restó.
import type { PerfilLocal } from "./perfil.ts";
import { mismaRegion, nombreRegion } from "./regiones.ts";

/** Las partes del calce, en el orden en que se muestran. */
export const PARTES = ["producto", "rubro", "territorio", "monto", "exigencias"] as const;
export type Parte = (typeof PARTES)[number];

/**
 * Peso de cada parte sobre 100. "Producto" manda porque es lo que de verdad
 * decide si una compra sirve; "exigencias" solo descuenta.
 */
export const PESOS: Record<Parte, number> = {
  producto: 45,
  rubro: 20,
  territorio: 20,
  monto: 15,
  exigencias: 0,
};

/** Lo más que pueden descontar las exigencias, en puntos del total. */
export const TOPE_DESCUENTO_EXIGENCIAS = 25;

/** Lo que el calce necesita saber de una compra. Todo sale de nuestra base. */
export type CompraParaCalce = {
  codigo: string;
  nombre: string;
  /** Texto adicional donde buscar las palabras: descripción, ítems. */
  descripcion?: string | null;
  /** Segmentos UNSPSC (dos dígitos) de los ítems de la compra. */
  rubros?: string[];
  region?: string | null;
  /** Lo que la compra publica como monto, sea un estimado o un tope. */
  monto?: number | null;
  /**
   * `true` cuando ese monto es un tope de gasto y no un estimado, que es el
   * caso de toda Compra Ágil: el organismo declara hasta cuánto puede gastar y
   * lo adjudicado suele ser menos. Solo cambia lo que dice el porqué; la
   * comparación es la misma, porque inventar un factor para castigarla sería
   * justo el modelo opaco que este archivo evita.
   */
  montoEsTope?: boolean;
  /** Exigencias detectadas: descuentan porque encarecen ofertar. */
  visitaTerreno?: boolean;
  muestras?: boolean;
  exigeExperiencia?: boolean;
  /** Anexos exigidos que el proveedor no declara tener. */
  anexosFaltantes?: number;
};

export type AporteParte = {
  parte: Parte;
  /** Puntos que aportó al total, ya ponderados. Negativo en exigencias. */
  puntos: number;
  /** Lo más que podía aportar esta parte. */
  maximo: number;
  /** En palabras: por qué dio eso. Se muestra tal cual. */
  porque: string;
};

export type Calce = {
  /** 0 a 100. Si `excluida`, es 0. */
  total: number;
  partes: AporteParte[];
  /** Palabras del perfil que aparecieron en la compra. */
  calzaron: string[];
  /** `true` si una palabra de `excluir` la sacó de la lista. */
  excluida: boolean;
  /** Qué palabra la excluyó, para poder decirlo en pantalla. */
  excluyo: string | null;
};

// ─── Comparación de texto ──────────────────────────────────────────────────

/**
 * Normaliza para comparar: minúsculas y sin tildes, igual que hace la
 * configuración `es_sin_tildes` del buscador en Postgres, para que "construccion"
 * calce con "construcción" y no haya dos criterios distintos en el proyecto.
 */
export function sinTildes(texto: string): string {
  return texto
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ñ/g, "n");
}

/**
 * `true` si `aguja` aparece en `pajar` como palabra, no como trozo de otra: así
 * "obra" no calza con "maniobra". Una aguja de varias palabras se busca entera.
 */
export function apareceComoPalabra(pajar: string, aguja: string): boolean {
  const p = ` ${sinTildes(pajar).replace(/[^a-z0-9]+/g, " ").trim()} `;
  const a = sinTildes(aguja).replace(/[^a-z0-9]+/g, " ").trim();
  if (!a) return false;
  return p.includes(` ${a} `);
}

// ─── El cálculo ────────────────────────────────────────────────────────────

function textoDeLaCompra(c: CompraParaCalce): string {
  return [c.nombre, c.descripcion ?? ""].join(" ");
}

/** Parte "producto": cuántas palabras del perfil aparecen en la compra. */
function producto(c: CompraParaCalce, p: PerfilLocal): { aporte: AporteParte; calzaron: string[] } {
  const maximo = PESOS.producto;
  const texto = textoDeLaCompra(c);
  const calzaron = p.palabras.filter((palabra) => apareceComoPalabra(texto, palabra));
  if (p.palabras.length === 0) {
    return {
      aporte: { parte: "producto", puntos: 0, maximo, porque: "No pusiste palabras de lo que vendes." },
      calzaron,
    };
  }
  // La primera palabra que calza vale más que la quinta: una sola coincidencia
  // clara ya dice que la compra sirve, y exigir todas castigaría a quien
  // describe bien su rubro con varias palabras. Por eso el piso es 0,6 del
  // máximo con una sola, y se llega al máximo cuando calzan todas.
  const proporcion = calzaron.length === 0 ? 0 : 0.6 + 0.4 * (calzaron.length / p.palabras.length);
  const puntos = Math.round(maximo * proporcion);
  return {
    aporte: {
      parte: "producto",
      puntos,
      maximo,
      porque:
        calzaron.length === 0
          ? "Ninguna de tus palabras aparece en esta compra."
          : `Calzaron ${calzaron.length} de tus ${p.palabras.length} palabras: ${calzaron.join(", ")}.`,
    },
    calzaron,
  };
}

function rubro(c: CompraParaCalce, p: PerfilLocal): AporteParte {
  const maximo = PESOS.rubro;
  if (p.rubros.length === 0) {
    return { parte: "rubro", puntos: 0, maximo, porque: "No elegiste rubros." };
  }
  const deLaCompra = c.rubros ?? [];
  if (deLaCompra.length === 0) {
    // Sin ítems cargados no se puede afirmar ni negar: se da la mitad, y se
    // dice, en vez de castigar a la compra por un dato que nos falta a nosotros.
    return {
      parte: "rubro",
      puntos: Math.round(maximo / 2),
      maximo,
      porque: "Esta compra todavía no tiene sus productos cargados, así que el rubro no se pudo comprobar.",
    };
  }
  const comunes = deLaCompra.filter((r) => p.rubros.includes(r));
  return {
    parte: "rubro",
    puntos: comunes.length > 0 ? maximo : 0,
    maximo,
    porque:
      comunes.length > 0
        ? `La compra es del rubro ${comunes.join(", ")}, que está en tu perfil.`
        : `La compra es del rubro ${deLaCompra.join(", ")} y tú elegiste ${p.rubros.join(", ")}.`,
  };
}

function territorio(c: CompraParaCalce, p: PerfilLocal): AporteParte {
  const maximo = PESOS.territorio;
  if (!p.region && p.despacho.length === 0) {
    return { parte: "territorio", puntos: 0, maximo, porque: "No dijiste dónde estás ni a dónde despachas." };
  }
  if (!c.region) {
    return {
      parte: "territorio",
      puntos: Math.round(maximo / 2),
      maximo,
      porque: "Esta compra no declara región.",
    };
  }
  // La comparación pasa por `mismaRegion` y no por `sinTildes`: las dos API
  // escriben O'Higgins distinto (apóstrofo contra acento agudo suelto) y quitar
  // las tildes no las junta. Ver lib/regiones.ts.
  const region = nombreRegion(c.region) ?? c.region;
  if (p.region && mismaRegion(p.region, c.region)) {
    return { parte: "territorio", puntos: maximo, maximo, porque: `Es en tu región: ${region}.` };
  }
  if (p.despacho.some((d) => mismaRegion(d, c.region))) {
    return { parte: "territorio", puntos: maximo, maximo, porque: `Despachas a ${region}.` };
  }
  return { parte: "territorio", puntos: 0, maximo, porque: `Es en ${region} y tú no despachas ahí.` };
}

function monto(c: CompraParaCalce, p: PerfilLocal): AporteParte {
  const maximo = PESOS.monto;
  if (p.montoMin === null) {
    return { parte: "monto", puntos: 0, maximo, porque: "No pusiste un monto mínimo." };
  }
  if (c.monto === null || c.monto === undefined) {
    return {
      parte: "monto",
      puntos: Math.round(maximo / 2),
      maximo,
      porque: c.montoEsTope ? "Esta compra no publica su monto disponible." : "Esta compra no publica monto estimado.",
    };
  }
  const pesos = (n: number) => `$${n.toLocaleString("es-CL")}`;
  // Un tope de gasto se compara igual que un estimado, pero no se cuenta igual:
  // el estimado se puede superar al adjudicar y el tope no, así que "pasa tu
  // mínimo" sería decir de más. Se dice lo que es y queda a la vista.
  const comoTope = (n: number) => (c.montoEsTope ? `Hasta ${pesos(n)} (es el tope disponible, no un estimado)` : pesos(n));
  if (c.monto >= p.montoMin) {
    return {
      parte: "monto",
      puntos: maximo,
      maximo,
      porque: c.montoEsTope
        ? `${comoTope(c.monto)}, así que puede llegar a tu mínimo de ${pesos(p.montoMin)}, aunque lo adjudicado suele ser menos.`
        : `${pesos(c.monto)} pasa tu mínimo de ${pesos(p.montoMin)}.`,
    };
  }
  // Justo por debajo del mínimo no es lo mismo que la décima parte.
  const proporcion = p.montoMin === 0 ? 1 : c.monto / p.montoMin;
  return {
    parte: "monto",
    puntos: Math.round(maximo * Math.max(0, proporcion)),
    maximo,
    porque: c.montoEsTope
      ? `${comoTope(c.monto)}, y ni así alcanza tu mínimo de ${pesos(p.montoMin)}.`
      : `${pesos(c.monto)} queda bajo tu mínimo de ${pesos(p.montoMin)}.`,
  };
}

function exigencias(c: CompraParaCalce): AporteParte {
  const razones: string[] = [];
  let descuento = 0;
  if (c.visitaTerreno) {
    descuento += 8;
    razones.push("exige visita a terreno");
  }
  if (c.muestras) {
    descuento += 6;
    razones.push("pide muestras");
  }
  if (c.exigeExperiencia) {
    descuento += 6;
    razones.push("exige experiencia previa");
  }
  const anexos = c.anexosFaltantes ?? 0;
  if (anexos > 0) {
    descuento += Math.min(10, anexos * 3);
    razones.push(`faltan ${anexos} anexo${anexos === 1 ? "" : "s"}`);
  }
  descuento = Math.min(TOPE_DESCUENTO_EXIGENCIAS, descuento);
  return {
    parte: "exigencias",
    puntos: -descuento,
    maximo: 0,
    porque: razones.length === 0 ? "Sin exigencias que encarezcan ofertar." : `Descuenta porque ${razones.join(", ")}.`,
  };
}

/**
 * Calcula el calce de una compra contra el perfil. Nunca lanza: una compra
 * incompleta da un calce bajo con su porqué, no un error.
 */
export function calcular(compra: CompraParaCalce, perfil: PerfilLocal): Calce {
  const texto = textoDeLaCompra(compra);
  const excluyo = perfil.excluir.find((palabra) => apareceComoPalabra(texto, palabra)) ?? null;
  const partesVacias = PARTES.map((parte) => ({
    parte,
    puntos: 0,
    maximo: PESOS[parte],
    porque: excluyo ? `Excluida por tu palabra "${excluyo}".` : "",
  }));
  if (excluyo) {
    return { total: 0, partes: partesVacias, calzaron: [], excluida: true, excluyo };
  }

  const { aporte: aporteProducto, calzaron } = producto(compra, perfil);
  const partes = [aporteProducto, rubro(compra, perfil), territorio(compra, perfil), monto(compra, perfil), exigencias(compra)];
  const bruto = partes.reduce((suma, p) => suma + p.puntos, 0);
  return {
    total: Math.max(0, Math.min(100, bruto)),
    partes,
    calzaron,
    excluida: false,
    excluyo: null,
  };
}

// ─── El orden "conviene" ───────────────────────────────────────────────────

/**
 * El único orden que mezcla señales, y por eso se declara en pantalla:
 * **calce × monto esperado ÷ oferentes esperados**. Un calce alto en una compra
 * chica donde compiten veinte no conviene más que un calce medio en una grande
 * donde compiten tres.
 *
 * `montoEsperado` sale de la mediana adjudicada del grupo y `oferentes` de
 * `median_bidders`; cuando falta alguno se usa un valor neutro y la interfaz
 * debe decir que el dato no está.
 */
export function conviene(calce: number, montoEsperado: number | null, oferentes: number | null): number {
  const monto = montoEsperado !== null && montoEsperado > 0 ? montoEsperado : 1;
  const competencia = oferentes !== null && oferentes > 0 ? oferentes : 1;
  return (calce / 100) * (monto / competencia);
}
