// Novedades del registro (1.2, bloque de consulta): compara la base nueva con la publicada antes
// y apunta en la nueva qué productos se han autorizado, cancelado o cambiado. Se guardan las de
// las últimas semanas (las anteriores vienen en la base publicada) para que la app las enseñe
// aunque se instale hoy.
// Uso: node tool/datos/novedades.ts <base nueva.db> [base anterior.db]
// Se compara por n.º de registro: el MAPA a veces cambia el id de un producto (11-12-2026) y el
// registro no. Sin base anterior (la primera vez) no se apunta nada.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** Semanas de novedades que se guardan en cada base. */
export const SEMANAS = 8;

export type TipoNovedad = 'alta' | 'baja' | 'limite_venta' | 'usos';

export type Novedad = {
  fecha: string;
  registro: string;
  nombre: string;
  titular: string | null;
  tipo: TipoNovedad;
  /** Con «usos»: cuántos usos nuevos y cuántos quitados. */
  mas: number;
  menos: number;
};

type Producto = {
  registro: string;
  nombre: string;
  titular: string | null;
  estado: string;
  limite_venta: string | null;
};

function productos(db: DatabaseSync, esquema: string): Map<string, Producto> {
  const filas = db
    .prepare(`SELECT registro, nombre, titular, estado, limite_venta FROM ${esquema}.producto`)
    .all() as Producto[];
  return new Map(filas.map((p) => [p.registro, p]));
}

/** Huella de cada uso, por registro (sin el id del producto, que puede cambiar). */
function usos(db: DatabaseSync, esquema: string): Map<string, Map<string, number>> {
  const filas = db
    .prepare(
      `SELECT p.registro AS r, u.cultivo_id, u.agente_id, u.dosis_min, u.dosis_max, u.unidad,
         u.plazo, u.aplicaciones, u.intervalo, u.tipo_usuario
       FROM ${esquema}.uso u JOIN ${esquema}.producto p ON p.id = u.producto_id`,
    )
    .all() as Record<string, string | number | null>[];
  const mapa = new Map<string, Map<string, number>>();
  for (const { r, ...resto } of filas) {
    const huella = Object.values(resto).join('|');
    const de = mapa.get(String(r)) ?? new Map<string, number>();
    de.set(huella, (de.get(huella) ?? 0) + 1);
    mapa.set(String(r), de);
  }
  return mapa;
}

/** Cuántas huellas hay en `a` que no están en `b` (contando repetidas). */
function sobran(a: Map<string, number> | undefined, b: Map<string, number> | undefined) {
  let n = 0;
  for (const [h, veces] of a ?? []) n += Math.max(0, veces - (b?.get(h) ?? 0));
  return n;
}

/** Lo que ha cambiado entre la base anterior (esquema `a`) y la nueva (`main`). */
export function calcular(db: DatabaseSync, fecha: string): Novedad[] {
  const antes = productos(db, 'a');
  const ahora = productos(db, 'main');
  const usosAntes = usos(db, 'a');
  const usosAhora = usos(db, 'main');
  const lista: Novedad[] = [];
  const nueva = (p: Producto, tipo: TipoNovedad, mas = 0, menos = 0): Novedad => ({
    fecha,
    registro: p.registro,
    nombre: p.nombre,
    titular: p.titular,
    tipo,
    mas,
    menos,
  });

  for (const [registro, p] of ahora) {
    const a = antes.get(registro);
    const vigente = p.estado === 'Vigente';
    if (!a || (a.estado !== 'Vigente' && vigente)) {
      if (vigente) lista.push(nueva(p, 'alta'));
      continue;
    }
    if (a.estado === 'Vigente' && !vigente) {
      lista.push(nueva(p, 'baja'));
      continue;
    }
    if (!vigente) continue;
    if (p.limite_venta && p.limite_venta !== a.limite_venta) lista.push(nueva(p, 'limite_venta'));
    const mas = sobran(usosAhora.get(registro), usosAntes.get(registro));
    const menos = sobran(usosAntes.get(registro), usosAhora.get(registro));
    if (mas || menos) lista.push(nueva(p, 'usos', mas, menos));
  }
  // Un producto vigente que desaparece de los datos también es una baja.
  for (const [registro, a] of antes) {
    if (!ahora.has(registro) && a.estado === 'Vigente') lista.push(nueva(a, 'baja'));
  }
  const orden: TipoNovedad[] = ['alta', 'baja', 'limite_venta', 'usos'];
  return lista.sort(
    (x, y) =>
      orden.indexOf(x.tipo) - orden.indexOf(y.tipo) || x.nombre.localeCompare(y.nombre, 'es'),
  );
}

/** «2026-12-11» menos n días. */
export function restarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d - dias)).toISOString().slice(0, 10);
}

/**
 * Crea la tabla `novedad` en la base nueva con lo de esta publicación más lo guardado en la
 * anterior de las últimas SEMANAS. Devuelve cuántas novedades nuevas hay.
 */
export function anadirNovedades(rutaNueva: string, rutaAnterior: string | null): number {
  const db = new DatabaseSync(rutaNueva);
  try {
    const fecha = (
      db.prepare("SELECT valor FROM info WHERE clave = 'fecha_datos'").get() as { valor: string }
    ).valor;
    db.exec(`
      DROP TABLE IF EXISTS novedad;
      CREATE TABLE novedad (fecha TEXT NOT NULL, registro TEXT NOT NULL, nombre TEXT NOT NULL,
        titular TEXT, tipo TEXT NOT NULL, mas INTEGER NOT NULL DEFAULT 0,
        menos INTEGER NOT NULL DEFAULT 0);
    `);
    if (!rutaAnterior) return 0;
    db.prepare('ATTACH DATABASE ? AS a').run(rutaAnterior);
    const fechaAnterior = (
      db.prepare("SELECT valor FROM a.info WHERE clave = 'fecha_datos'").get() as { valor: string }
    ).valor;
    // La misma fecha (se vuelve a publicar con otro conversor): se guardan las de la anterior.
    const lista = fechaAnterior < fecha ? calcular(db, fecha) : [];
    const ins = db.prepare('INSERT INTO novedad VALUES (?, ?, ?, ?, ?, ?, ?)');
    db.exec('BEGIN');
    const hayTabla = db
      .prepare("SELECT 1 FROM a.sqlite_master WHERE type = 'table' AND name = 'novedad'")
      .get();
    if (hayTabla) {
      db.prepare(
        `INSERT INTO novedad SELECT fecha, registro, nombre, titular, tipo, mas, menos
         FROM a.novedad WHERE fecha >= ? AND (fecha < ? OR ? = ?)`,
      ).run(restarDias(fecha, SEMANAS * 7), fecha, fechaAnterior, fecha);
    }
    for (const n of lista) {
      ins.run(n.fecha, n.registro, n.nombre, n.titular, n.tipo, n.mas, n.menos);
    }
    db.exec('COMMIT');
    db.exec('DETACH DATABASE a');
    db.exec('CREATE INDEX novedad_fecha ON novedad(fecha)');
    return lista.length;
  } finally {
    db.close();
  }
}

// Ejecución directa: node tool/datos/novedades.ts <nueva.db> [anterior.db]
if (process.argv[1]?.endsWith('novedades.ts')) {
  const [nueva, anterior] = process.argv.slice(2);
  if (!nueva) {
    console.error('Uso: node tool/datos/novedades.ts <base nueva.db> [base anterior.db]');
    process.exit(1);
  }
  const hay = anterior && fs.existsSync(anterior) ? anterior : null;
  const n = anadirNovedades(nueva, hay);
  console.log(hay ? `Novedades: ${n}` : 'Sin base anterior: tabla de novedades vacía');
}
