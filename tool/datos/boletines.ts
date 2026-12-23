// Boletines oficiales de avisos fitosanitarios (bloque 3 de D90, fase A): cada día mira la página
// donde cada comunidad lista sus boletines y apunta los enlaces nuevos (título, enlace y día en que
// se vieron). No lee los PDF: la app enseña el título y abre el boletín en su web.
// Solo se leen páginas que su robots.txt permite (Extremadura y la C. Valenciana no lo permiten).
// Castilla-La Mancha no da los enlaces a un lector sin navegador y La Rioja los protege con una
// comprobación anti-robots (15-12-2026): no están. Bizkaia carga la lista con JavaScript, y
// Navarra, Murcia, Madrid, Asturias, Cantabria, Canarias y Castilla y León no tienen una página
// de boletines que se haya encontrado.
// Uso: node tool/datos/boletines.ts <salida.json> [boletines anteriores.json]
import fs from 'node:fs';

/** Boletines que se guardan de cada comunidad. */
export const POR_COMUNIDAD = 15;

export const AGENTE = 'SulfataBot/1.0 (+https://005jan.github.io/sulfata-legal/)';

export type Fuente = {
  /** Código de la comunidad (el de la app). */
  ccaa: string;
  nombre: string;
  /** Quién lo publica, para citarlo. */
  organismo: string;
  licencia: string | null;
  /** Página con la lista; con el año, si cambia cada año (se prueba también el anterior). */
  pagina: (ano: number) => string;
  porAno?: boolean;
  /** El enlace es un boletín si su dirección y su texto cumplen esto. */
  enlace: (url: string, texto: string) => boolean;
  /** Título limpio a partir del texto del enlace. */
  titulo?: (texto: string, ano: number, url: string) => string;
  /** Si la página no los pone del más nuevo al más viejo: clave para ordenar (mayor, antes). */
  orden?: (titulo: string) => string;
  /** Día de publicación (AAAA-MM-DD) de cada enlace, si la página lo pone junto a él. */
  fechas?: (html: string, base: string) => Map<string, string>;
  /**
   * La página tiene un enlace fijo por aviso y cambia el fichero: la fecha es la del fichero
   * (Last-Modified), se ordena por ella y no se guardan los que ya no están en la página.
   */
  mismoEnlace?: (url: string) => boolean;
};

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const MESOS = [
  'gener',
  'febrer',
  'març',
  'abril',
  'maig',
  'juny',
  'juliol',
  'agost',
  'setembre',
  'octubre',
  'novembre',
  'desembre',
];

/** Número del mes (1-12) en castellano o catalán; 0 si no lo es. */
const numeroMes = (mes: string) => MESES.indexOf(mes) + 1 || MESOS.indexOf(mes) + 1;

/** «… del día 20 de octubre de 2026 …» o «… do 13/11/2026 …» → «2026-10-20»; «… Noviembre-diciembre 2026» → «2026-11-00». */
export function fechaEnTitulo(titulo: string): string {
  const t = titulo.toLowerCase();
  const num = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(t);
  if (num) return `${num[3]}-${num[2].padStart(2, '0')}-${num[1].padStart(2, '0')}`;
  const dia = /(\d{1,2}) de ([a-z]+) de (\d{4})/.exec(t);
  if (dia && numeroMes(dia[2])) {
    return `${dia[3]}-${String(numeroMes(dia[2])).padStart(2, '0')}-${dia[1].padStart(2, '0')}`;
  }
  const mes = /(?:^|[^a-zç])([a-zç]+)(?:-[a-z]+)? (?:de )?(\d{4})/.exec(t);
  if (mes && numeroMes(mes[1])) {
    return `${mes[2]}-${String(numeroMes(mes[1])).padStart(2, '0')}-00`;
  }
  return '';
}

const sinTamano = (t: string) =>
  t
    .replace(/\s*\((?:PDF|pdf)[^)]*\)\s*$/, '')
    .replace(/\.pdf\s+[\d.,]+\s*[KM]B$/i, '')
    .trim();

/** «22/12/26» o «29/10/2026» → «2026-12-22»; vacío si no es una fecha. */
function diaISO(d: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(d);
  if (!m) return '';
  return `${m[3].length === 2 ? '20' : ''}${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Fechas de una página con un patrón que da la dirección y el día (grupos «url» y «dia»). */
function fechasCon(patron: RegExp) {
  return (html: string, base: string): Map<string, string> => {
    const m = new Map<string, string>();
    for (const x of html.matchAll(patron)) {
      const dia = diaISO(x.groups!.dia);
      if (dia) m.set(new URL(texto(x.groups!.url), base).href, dia);
    }
    return m;
  };
}

/** «…/butlletins-…-per-al-mes-de-desembre-de-2026/…» → «Butlletí mensual: desembre de 2026». */
function titolMensual(t: string, url: string): string {
  const m = /-mes-d(?:e-|-)?([a-zç]+)-de-(\d{4})/.exec(decodeURIComponent(url).toLowerCase());
  return m && numeroMes(m[1]) ? `Butlletí mensual: ${m[1]} de ${m[2]}` : t;
}

export const FUENTES: Fuente[] = [
  {
    ccaa: 'AN',
    nombre: 'Andalucía',
    organismo: 'Junta de Andalucía (RAIF)',
    licencia: 'CC BY 4.0',
    pagina: () => 'https://www.juntadeandalucia.es/agriculturapescaaguaydesarrollorural/raif/',
    // Las entradas de «Actualidad fitosanitaria»: títulos largos, sin el informe meteorológico.
    enlace: (url, texto) =>
      /\/raif\/[a-z0-9-]{20,}\/$/.test(url) &&
      texto.length >= 30 &&
      !/meteorol[oó]gico/i.test(texto),
    // <h3><a href="…">título</a></h3><span class="meta-date">22/12/26</span>
    fechas: fechasCon(
      /<a\b[^>]*?\bhref="(?<url>[^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*<\/a>\s*<\/h3>\s*<span class="meta-date">(?<dia>[\d/]+)</g,
    ),
  },
  {
    ccaa: 'AR',
    nombre: 'Aragón',
    organismo: 'Gobierno de Aragón, Centro de Sanidad y Certificación Vegetal',
    licencia: 'CC BY 4.0',
    pagina: () => 'https://www.aragon.es/-/boletin-fitosanitario-de-avisos-e-informaciones',
    enlace: (_url, texto) => /^(Bolet[ií]n n[uú]mero|Aviso)\s+\d+/i.test(texto),
    titulo: sinTamano,
    // La página pone primero los boletines y después los avisos.
    orden: fechaEnTitulo,
  },
  {
    ccaa: 'IB',
    nombre: 'Illes Balears',
    organismo: 'Govern de les Illes Balears, Servei d’Agricultura (Sanitat Vegetal)',
    licencia: null,
    pagina: (ano) => `https://www.caib.es/sites/sanitatvegetal/ca/l/novetats_i_avisos/${ano}/`,
    porAno: true,
    enlace: (url, texto) =>
      /\/sites\/sanitatvegetal\/ca\/n\/[^/]+\/?$/.test(url) && texto.length >= 15,
    // <span class="imc--data">29/10/2026</span><p class="imc--titol"><a href="…">título</a>
    fechas: fechasCon(
      /<span class="imc--data">(?<dia>[\d/]+)<\/span>\s*<p class="imc--titol">\s*<a href="(?<url>[^"]+)"/g,
    ),
  },
  {
    ccaa: 'CT',
    nombre: 'Catalunya',
    organismo: 'Generalitat de Catalunya, Servei de Sanitat Vegetal (Ruralcat)',
    licencia: null,
    pagina: () => 'https://ruralcat.gencat.cat/avisos.fitosanitaris',
    // El butlletí mensual (una notícia) y l'avís de cada estació: el PDF es canvia sense canviar
    // l'enllaç.
    enlace: (url, texto) =>
      texto.length >= 4 &&
      (/ruralcat\.gencat\.cat\/documents\//.test(url) ||
        (/\/noticia\//.test(url) && /^Darrer butllet[ií]/i.test(texto))),
    titulo: (t, _ano, url) =>
      /butllet[ií]/i.test(t) ? titolMensual(t, url) : `Estació d’avisos: ${t}`,
    mismoEnlace: (url) => /\/documents\//.test(url),
  },
  {
    ccaa: 'GA',
    nombre: 'Galicia',
    organismo: 'Xunta de Galicia, Consellería do Medio Rural (Sanidade Forestal)',
    licencia: null,
    pagina: () =>
      'https://ovmediorural.xunta.gal/es/servicios/publicaciones-electronicas-periodicas',
    // Los avisos de sanidad forestal (castaño, pino, eucalipto…) del año; los de años pasados
    // están en otra carpeta (ficheiros_aviso_sanidade_forestal) y no se cogen.
    enlace: (url, texto) =>
      /\/boletins-sanidade-forestal\/[^/]+\.pdf$/i.test(url) &&
      /^(Aviso|Notificaci[oó]n) d[eo]l? \d/i.test(texto),
    orden: fechaEnTitulo,
  },
];

export type Boletin = {
  ccaa: string;
  titulo: string;
  url: string;
  visto: string;
  /** Día en que se publicó, si se sabe (va también delante del título). */
  fecha?: string;
};

export type Leido = { titulo: string; url: string; fecha?: string };

export type EstadoFuente = {
  ccaa: string;
  nombre: string;
  organismo: string;
  licencia: string | null;
  pagina: string;
  /** Se leyó bien la última vez (con algún boletín). */
  ok: boolean;
  /** Último día en que se leyó bien. */
  comprobado: string | null;
};

export type Archivo = {
  version: 1;
  generado: string;
  fuentes: EstadoFuente[];
  boletines: Boletin[];
};

// ── Leer enlaces de una página ──

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  agrave: 'à',
  egrave: 'è',
  ograve: 'ò',
  ccedil: 'ç',
  middot: '·',
  ordm: 'º',
  ordf: 'ª',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
};

export function texto(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Enlaces de la página en su orden (el más nuevo arriba en todas las fuentes), sin repetir. */
export function enlaces(html: string, base: string): { url: string; texto: string }[] {
  const vistos = new Map<string, { url: string; texto: string }>();
  const lista: { url: string; texto: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = texto(m[2]);
    if (!href || href.startsWith('#') || /^(mailto|javascript|tel):/i.test(href)) continue;
    let url: string;
    try {
      url = new URL(href, base).href;
    } catch {
      continue;
    }
    const t = texto(m[3]);
    const ya = vistos.get(url);
    // El mismo enlace en la imagen (sin texto) y en el título: vale el que tiene texto.
    if (ya) {
      if (!ya.texto && t) ya.texto = t;
      continue;
    }
    const e = { url, texto: t };
    vistos.set(url, e);
    lista.push(e);
  }
  return lista;
}

export function boletinesDe(fuente: Fuente, html: string, base: string, ano: number): Leido[] {
  const fechas = fuente.fechas?.(html, base);
  const lista = enlaces(html, base)
    .filter((e) => fuente.enlace(e.url, e.texto))
    .map((e): Leido => {
      const fecha = fechas?.get(e.url);
      return {
        url: e.url,
        titulo: fuente.titulo ? fuente.titulo(e.texto, ano, e.url) : e.texto,
        ...(fecha && { fecha }),
      };
    })
    .filter((b) => b.titulo);
  const orden = fuente.orden;
  if (!orden) return lista;
  // sort es estable: a igual clave, el orden de la página.
  return lista
    .map((b, i) => ({ b, i, k: orden(b.titulo) }))
    .sort((x, y) => (x.k === y.k ? x.i - y.i : x.k < y.k ? 1 : -1))
    .map((x) => x.b);
}

// ── robots.txt ──

/** ¿Deja robots.txt leer esa ruta? Grupo de nuestro agente o, si no hay, el de «*». */
export function permitido(robots: string, ruta: string, agente = 'SulfataBot'): boolean {
  type Grupo = { agentes: string[]; reglas: { permitir: boolean; patron: string }[] };
  const grupos: Grupo[] = [];
  let actual: Grupo | null = null;
  let leyendoAgentes = false;
  for (const linea of robots.split(/\r?\n/)) {
    const l = linea.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(l);
    if (!m) continue;
    const campo = m[1].toLowerCase();
    const valor = m[2].trim();
    if (campo === 'user-agent') {
      if (!leyendoAgentes || !actual) {
        actual = { agentes: [], reglas: [] };
        grupos.push(actual);
      }
      actual.agentes.push(valor.toLowerCase());
      leyendoAgentes = true;
    } else if ((campo === 'allow' || campo === 'disallow') && actual) {
      leyendoAgentes = false;
      if (valor) actual.reglas.push({ permitir: campo === 'allow', patron: valor });
    } else {
      leyendoAgentes = false;
    }
  }
  const nuestro = grupos.filter((g) => g.agentes.some((a) => agente.toLowerCase().startsWith(a)));
  const aplicables = nuestro.length ? nuestro : grupos.filter((g) => g.agentes.includes('*'));
  let mejor: { permitir: boolean; largo: number } | null = null;
  for (const r of aplicables.flatMap((g) => g.reglas)) {
    const fin = r.patron.endsWith('$');
    const cuerpo = (fin ? r.patron.slice(0, -1) : r.patron)
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    const exp = new RegExp(`^${cuerpo}${fin ? '$' : ''}`);
    if (!exp.test(ruta)) continue;
    const largo = r.patron.length;
    // Gana la regla más larga; a igual largo, la que permite.
    if (!mejor || largo > mejor.largo || (largo === mejor.largo && r.permitir)) {
      mejor = { permitir: r.permitir, largo };
    }
  }
  return mejor ? mejor.permitir : true;
}

// ── Juntar con lo anterior ──

// La app sabe si un boletín es nuevo por su enlace. Cuando cambia el fichero de un enlace fijo se le
// añade esta marca (el navegador la ignora) para que salga como nuevo y avise.
const MARCA = '#avis=';
const sinMarca = (url: string) => url.replace(/#avis=[\d-]+$/, '');

const conFecha = (titulo: string, fecha: string | undefined) =>
  fecha ? `${fecha.split('-').reverse().join('/')} · ${titulo}` : titulo;

/**
 * Un boletín leído, con lo que ya se sabía de él. El enlace solo cambia si el fichero es más nuevo
 * que el que ya se conocía: la primera vez que se sabe su fecha, no (si no, todos los avisos viejos
 * saldrían como nuevos y avisarían de golpe).
 */
function juntar(f: Fuente, b: Leido, antes: Boletin | undefined, hoy: string): Boletin {
  const fecha = b.fecha ?? antes?.fecha;
  const renovado = !!antes?.fecha && !!b.fecha && b.fecha > antes.fecha;
  return {
    ccaa: f.ccaa,
    titulo: conFecha(b.titulo, fecha),
    url: f.mismoEnlace?.(b.url)
      ? renovado
        ? `${b.url}${MARCA}${b.fecha}`
        : (antes?.url ?? b.url)
      : b.url,
    visto: antes && !(renovado && f.mismoEnlace?.(b.url)) ? antes.visto : hoy,
    ...(fecha && { fecha }),
  };
}

/**
 * Los boletines de cada fuente leída bien van delante en el orden de su página; los ya vistos
 * guardan su día. De las fuentes que fallan se queda lo anterior. Como mucho POR_COMUNIDAD.
 */
export function fusionar(
  anterior: Archivo | null,
  leidos: Map<string, Leido[] | null>,
  hoy: string,
  fuentes: Fuente[] = FUENTES,
  paginas: Map<string, string> = new Map(),
): Archivo {
  const previos = anterior?.boletines ?? [];
  const boletines: Boletin[] = [];
  const estados: EstadoFuente[] = [];
  for (const f of fuentes) {
    const antes = previos.filter((b) => b.ccaa === f.ccaa);
    const estadoAntes = anterior?.fuentes.find((e) => e.ccaa === f.ccaa);
    const nuevos = leidos.get(f.ccaa);
    const ok = !!nuevos && nuevos.length > 0;
    let lista: Boletin[];
    if (ok) {
      const conocidos = new Map(antes.map((b) => [sinMarca(b.url), b]));
      const leidosAhora = nuevos!.map((b) => juntar(f, b, conocidos.get(b.url), hoy));
      if (f.mismoEnlace) {
        // Del más nuevo al más viejo (sort es estable); la página tiene todos los vigentes.
        const clave = (b: Boletin) => b.fecha ?? fechaEnTitulo(b.titulo);
        lista = leidosAhora.sort((x, y) => clave(y).localeCompare(clave(x)));
      } else {
        // Los que ya no están en la página (cambio de año) se quedan detrás.
        const urls = new Set(leidosAhora.map((b) => b.url));
        lista = [...leidosAhora, ...antes.filter((b) => !urls.has(b.url))];
      }
    } else {
      lista = antes;
    }
    boletines.push(...lista.slice(0, POR_COMUNIDAD));
    estados.push({
      ccaa: f.ccaa,
      nombre: f.nombre,
      organismo: f.organismo,
      licencia: f.licencia,
      pagina: paginas.get(f.ccaa) ?? estadoAntes?.pagina ?? f.pagina(Number(hoy.slice(0, 4))),
      ok,
      comprobado: ok ? hoy : (estadoAntes?.comprobado ?? null),
    });
  }
  return { version: 1, generado: hoy, fuentes: estados, boletines };
}

// ── Descarga ──

async function bajar(url: string): Promise<{ estado: number; cuerpo: string }> {
  const r = await fetch(url, {
    headers: { 'User-Agent': AGENTE, Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' },
    signal: AbortSignal.timeout(30_000),
    redirect: 'follow',
  });
  return { estado: r.status, cuerpo: await r.text() };
}

/** Día (en España) en que se cambió el fichero, por su cabecera Last-Modified. */
export function diaDeCabecera(valor: string | null): string | undefined {
  const d = new Date(valor ?? '');
  if (Number.isNaN(d.getTime())) return undefined;
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(d);
}

async function fechaDelFichero(url: string): Promise<string | undefined> {
  try {
    const r = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': AGENTE },
      signal: AbortSignal.timeout(30_000),
      redirect: 'follow',
    });
    return r.ok ? diaDeCabecera(r.headers.get('last-modified')) : undefined;
  } catch {
    return undefined;
  }
}

const robotsPorHost = new Map<string, string | null>();

async function puedoLeer(url: string): Promise<'si' | 'no' | 'error'> {
  const u = new URL(url);
  if (!robotsPorHost.has(u.host)) {
    try {
      const r = await bajar(`${u.origin}/robots.txt`);
      // Sin robots.txt (4xx), todo permitido; con error del servidor, mejor no leer.
      robotsPorHost.set(u.host, r.estado < 400 ? r.cuerpo : r.estado < 500 ? '' : null);
    } catch {
      robotsPorHost.set(u.host, null);
    }
  }
  const robots = robotsPorHost.get(u.host);
  if (robots === null || robots === undefined) return 'error';
  return permitido(robots, u.pathname + u.search) ? 'si' : 'no';
}

async function leerFuente(
  f: Fuente,
  hoy: string,
): Promise<{ lista: Leido[] | null; pagina: string }> {
  const ano = Number(hoy.slice(0, 4));
  // La página del año anterior, solo en enero (la del año nuevo puede no existir todavía): si no,
  // se enseñarían boletines viejos como los últimos.
  const anos = f.porAno && hoy.slice(5, 7) === '01' ? [ano, ano - 1] : [ano];
  for (const a of anos) {
    const pagina = f.pagina(a);
    const puedo = await puedoLeer(pagina);
    if (puedo !== 'si') {
      console.log(
        puedo === 'no'
          ? `::warning::${f.nombre}: robots.txt no permite leer ${pagina}`
          : `::warning::${f.nombre}: no se ha podido leer el robots.txt de ${pagina}`,
      );
      return { lista: null, pagina };
    }
    try {
      const r = await bajar(pagina);
      const lista = r.estado < 400 ? boletinesDe(f, r.cuerpo, pagina, a) : [];
      for (const b of lista) {
        if (!f.mismoEnlace?.(b.url) || (await puedoLeer(b.url)) !== 'si') continue;
        const fecha = await fechaDelFichero(b.url);
        if (fecha) b.fecha = fecha;
        else console.log(`::warning::${f.nombre}: sin fecha en ${b.url}`);
      }
      // Para arreglar una fuente que ha cambiado: BOLETINES_DEPURAR=1 enseña lo que se ha leído.
      if (process.env.BOLETINES_DEPURAR) {
        for (const b of lista.slice(0, 12))
          console.log(`  ✓ ${b.fecha ?? '—'} ${b.titulo} | ${b.url}`);
        if (r.estado >= 400) console.log(`  HTTP ${r.estado}: ${r.cuerpo.slice(0, 400)}`);
        else if (!lista.length) {
          for (const e of enlaces(r.cuerpo, pagina).slice(0, 120)) {
            console.log(`  · ${e.texto.slice(0, 80)} | ${e.url}`);
          }
        }
      }
      if (lista.length) return { lista, pagina };
      console.log(`${f.nombre}: sin boletines en ${pagina} (HTTP ${r.estado})`);
    } catch (e) {
      console.log(`${f.nombre}: no se ha podido leer ${pagina}: ${(e as Error).message}`);
    }
  }
  console.log(`::warning::${f.nombre}: no se ha encontrado ningún boletín`);
  return { lista: null, pagina: f.pagina(ano) };
}

export async function actualizar(anterior: Archivo | null, hoy: string): Promise<Archivo> {
  const leidos = new Map<string, Leido[] | null>();
  const paginas = new Map<string, string>();
  for (const f of FUENTES) {
    const { lista, pagina } = await leerFuente(f, hoy);
    leidos.set(f.ccaa, lista);
    paginas.set(f.ccaa, pagina);
    console.log(`${f.nombre}: ${lista ? lista.length : 'error'}`);
  }
  return fusionar(anterior, leidos, hoy, FUENTES, paginas);
}

export function leerArchivo(ruta: string | undefined): Archivo | null {
  if (!ruta || !fs.existsSync(ruta)) return null;
  try {
    const a = JSON.parse(fs.readFileSync(ruta, 'utf8')) as Archivo;
    return a?.version === 1 && Array.isArray(a.boletines) ? a : null;
  } catch {
    return null;
  }
}

// Ejecución directa: node tool/datos/boletines.ts <salida.json> [anteriores.json]
if (process.argv[1]?.endsWith('boletines.ts')) {
  const [salida, anteriores] = process.argv.slice(2);
  if (!salida) {
    console.error('Uso: node tool/datos/boletines.ts <salida.json> [boletines anteriores.json]');
    process.exit(1);
  }
  const hoy = new Date().toISOString().slice(0, 10);
  const anterior = leerArchivo(anteriores);
  void actualizar(anterior, hoy).then((archivo) => {
    fs.writeFileSync(salida, JSON.stringify(archivo));
    // Lo que se publicaría; ★, lo que la app enseñaría (y avisaría) como nuevo.
    if (process.env.BOLETINES_DEPURAR) {
      const ya = new Set(anterior?.boletines.map((b) => b.url));
      for (const b of archivo.boletines) {
        console.log(`  ${ya.has(b.url) ? ' ' : '★'} ${b.ccaa} ${b.visto} ${b.titulo} | ${b.url}`);
      }
    }
    const bien = archivo.fuentes.filter((f) => f.ok).length;
    console.log(
      `Boletines: ${archivo.boletines.length}; fuentes leídas: ${bien}/${archivo.fuentes.length}`,
    );
    // Si no se ha podido leer ninguna, algo va mal (red, o han cambiado todas): que avise.
    if (!bien) process.exit(1);
  });
}
