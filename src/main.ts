
import 'zone.js';
import { Component, signal, computed } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';

// ========================================
// CONFIGURACIÓN
// ========================================

const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const OPENVERSE = 'https://api.openverse.org/v1/images/';
const API_BASE =
  location.hostname === 'localhost'
    ? 'http://localhost:3001'
    : 'https://idolquiz.onrender.com';

const EXTERNAL_API = `${API_BASE}/images`;

const CONFIG = {
  minimumConfidence: 70,
  imagesPerMember: 15,
  questionsPerTest: 20,
  useWikimedia: true,
  useOpenverse: true,
  useExternalProvider: true,
  useWikipedia: true
};

// ========================================
// TIPOS
// ========================================

type Photo = {
  url: string;
  source: string;
  title: string;
  provider: string;
  confidence: number;
};

type Member = {
  id: string;
  name: string;
  aliases: string[];
  images: Photo[];
  directFiles: string[];
  source: string;
};

type Question = {
  member: Member;
  photo: Photo;
};

type Hit = {
  id: string;
  label: string;
  description?: string;
};

type WikipediaMember = {
  name: string;
  aliases: string[];
};

// ========================================
// UTILIDADES
// ========================================

function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function uniqueStrings(values: string[]): string[] {
  const result = new Map<string, string>();

  for (const value of values) {
    if (!value?.trim()) continue;

    const key = normalize(value);

    if (!result.has(key)) {
      result.set(key, value.trim());
    }
  }

  return [...result.values()];
}

function isLatinName(value: string): boolean {
  return (
    /\p{Script=Latin}/u.test(value) &&
    !/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u
      .test(value)
  );
}

function containsName(
  text: string,
  name: string
): boolean {
  const words = normalize(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  const target = normalize(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  if (!target.length) return false;

  return words.some((_, index) =>
    target.every(
      (word, offset) => words[index + offset] === word
    )
  );
}

function shuffle<T>(array: T[]): T[] {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));

    [result[i], result[j]] = [
      result[j],
      result[i]
    ];
  }

  return result;
}

async function request(
  endpoint: string,
  params: Record<string, string> = {}
): Promise<any> {
  const url = new URL(endpoint);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(
      data.error.info ||
      data.error.message ||
      'Error de API'
    );
  }

  return data;
}

async function wiki(
  endpoint: string,
  params: Record<string, string>
): Promise<any> {
  return request(endpoint, {
    ...params,
    format: 'json',
    origin: '*'
  });
}

// ========================================
// NOMBRES ARTÍSTICOS
// ========================================

function getClaimNames(
  entity: any,
  property: string
): string[] {
  return (entity.claims?.[property] || [])
    .filter(
      (claim: any) => claim.rank !== 'deprecated'
    )
    .map((claim: any) => {
      const value = claim.mainsnak?.datavalue?.value;

      return typeof value === 'string'
        ? value
        : value?.text;
    })
    .filter(
      (value: any): value is string =>
        typeof value === 'string' &&
        value.trim().length > 0
    );
}

function getEntityAliases(entity: any): string[] {
  const labels = Object.values(
    entity.labels || {}
  ).map((label: any) => label.value);

  const aliases = Object.values(
    entity.aliases || {}
  ).flatMap((values: any) =>
    values.map((alias: any) => alias.value)
  );

  return uniqueStrings([
    ...labels,
    ...aliases,
    ...getClaimNames(entity, 'P742'),
    ...getClaimNames(entity, 'P1477'),
    ...getClaimNames(entity, 'P1559')
  ]);
}

function getArtistName(entity: any): string {
  const stageNames = getClaimNames(entity, 'P742');

  const birthNames = getClaimNames(entity, 'P1477')
    .map(normalize);

  const aliases = getEntityAliases(entity);

  const candidates = uniqueStrings([
    ...stageNames,
    entity.labels?.en?.value || '',
    entity.labels?.es?.value || '',
    ...aliases
  ]).filter(isLatinName);

  return (
    stageNames.find(isLatinName) ||
    candidates.find(
      name => !birthNames.includes(normalize(name))
    ) ||
    candidates[0] ||
    entity.labels?.en?.value ||
    entity.labels?.ko?.value ||
    entity.labels?.ja?.value ||
    entity.labels?.zh?.value ||
    entity.id
  );
}

// ========================================
// WIKIDATA: INTEGRANTES
// ========================================

async function getWikidataMembers(
  groupId: string
): Promise<{
  members: Member[];
  wikipediaTitle: string;
  groupAliases: string[];
}> {
  const data = await wiki(WIKIDATA, {
    action: 'wbgetentities',
    ids: groupId,
    props: 'claims|sitelinks|labels|aliases',
    languages: 'en|es|ko|ja|zh'
  });

  const group = data.entities[groupId];

  if (!group || group.missing !== undefined) {
    throw new Error('Grupo no encontrado');
  }

  const wikipediaTitle =
    group.sitelinks?.enwiki?.title || '';

  const groupAliases = getEntityAliases(group);

  const claims = group.claims?.P527 || [];

  const ids = [...new Set<string>(
    claims
      .filter(
        (claim: any) =>
          claim.rank !== 'deprecated' &&
          !claim.qualifiers?.P582
      )
      .map(
        (claim: any) =>
          claim.mainsnak?.datavalue?.value?.id
      )
      .filter(Boolean)
  )];

  console.log('Wikidata: relaciones P527', {
    totalClaims: claims.length,
    memberIds: ids
  });

  const members: Member[] = [];

  // Wikidata admite consultas por lotes.
  for (let offset = 0; offset < ids.length; offset += 40) {
    const batch = ids.slice(offset, offset + 40);

    const result = await wiki(WIKIDATA, {
      action: 'wbgetentities',
      ids: batch.join('|'),
      props: 'labels|aliases|claims',
      languages: 'en|es|ko|ja|zh'
    });

    for (const id of batch) {
      const entity = result.entities[id];

      if (!entity || entity.missing !== undefined) {
        continue;
      }

      const types = (entity.claims?.P31 || [])
        .map(
          (claim: any) =>
            claim.mainsnak?.datavalue?.value?.id
        )
        .filter(Boolean);

      if (
        types.length > 0 &&
        !types.includes('Q5')
      ) {
        continue;
      }

      const name = getArtistName(entity);

      const aliases = getEntityAliases(entity)
        .filter(
          alias => normalize(alias) !== normalize(name)
        );

      const directFiles: string[] =
        (entity.claims?.P18 || [])
          .filter(
            (claim: any) =>
              claim.rank !== 'deprecated'
          )
          .map(
            (claim: any) =>
              claim.mainsnak?.datavalue?.value
          )
          .filter(Boolean);

      members.push({
        id,
        name,
        aliases,
        directFiles,
        images: [],
        source: 'Wikidata'
      });
    }
  }

  return {
    members,
    wikipediaTitle,
    groupAliases
  };
}

// ========================================
// WIKIPEDIA: EXTRACCIÓN DE INTEGRANTES
// ========================================

function cleanMemberName(value: string): string {
  return value
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function validMemberName(name: string): boolean {
  if (!name || !isLatinName(name)) return false;

  if (name.length > 60) return false;

  if (
    /^(name|member|stage name|birth name|current|former|position|leader|unknown|n\/a|none)$/i
      .test(name)
  ) {
    return false;
  }

  if (/^\d+$/.test(name)) return false;

  return true;
}

function readTableRows(
  table: HTMLTableElement
): string[][] {
  const rows: string[][] = [];

  // Conserva las columnas cuando existen rowspan
  // y colspan.
  const pending = new Map<
    number,
    { value: string; remaining: number }
  >();

  for (const tr of Array.from(table.rows)) {
    const row: string[] = [];

    for (const [column, entry] of pending) {
      row[column] = entry.value;
      entry.remaining--;

      if (entry.remaining <= 0) {
        pending.delete(column);
      }
    }

    let column = 0;

    for (const cell of Array.from(tr.cells)) {
      while (row[column] !== undefined) {
        column++;
      }

      const value = (cell.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();

      const colspan = cell.colSpan || 1;
      const rowspan = cell.rowSpan || 1;

      for (let i = 0; i < colspan; i++) {
        row[column + i] = value;

        if (rowspan > 1) {
          pending.set(column + i, {
            value,
            remaining: rowspan - 1
          });
        }
      }

      column += colspan;
    }

    rows.push(row);
  }

  return rows;
}

function extractWikipediaTable(
  table: HTMLTableElement
): WikipediaMember[] {
  const rows = readTableRows(table);

  const result: WikipediaMember[] = [];

  let headerIndex = -1;
  let nameIndex = -1;
  let birthIndex = -1;
  let nativeIndex = -1;
  let statusIndex = -1;

  for (
    let i = 0;
    i < Math.min(rows.length, 5);
    i++
  ) {
    const headers = rows[i].map(normalize);

    let index = headers.findIndex(
      header => /stage name/.test(header)
    );

    if (index === -1) {
      index = headers.findIndex(
        header => /^(name|member|members)$/.test(header)
      );
    }

    if (index !== -1) {
      headerIndex = i;
      nameIndex = index;

      birthIndex = headers.findIndex(
        header => /birth name|real name/.test(header)
      );

      nativeIndex = headers.findIndex(
        header =>
          /^(hangul|korean|native name|korean name)$/
            .test(header)
      );

      statusIndex = headers.findIndex(
        header => /^(status|membership)$/.test(header)
      );

      break;
    }
  }

  if (nameIndex === -1) return [];

  for (const row of rows.slice(headerIndex + 1)) {
    const raw = row[nameIndex] || '';

    if (
      statusIndex !== -1 &&
      /former|departed|left the group/i
        .test(row[statusIndex] || '')
    ) {
      continue;
    }

    const name = cleanMemberName(raw);

    if (!validMemberName(name)) continue;

    const aliases = uniqueStrings([
      ...(raw.match(/\(([^)]+)\)/g) || [])
        .map(value => value.slice(1, -1)),
      birthIndex !== -1
        ? row[birthIndex] || ''
        : '',
      nativeIndex !== -1
        ? row[nativeIndex] || ''
        : ''
    ]).filter(
      alias => normalize(alias) !== normalize(name)
    );

    result.push({
      name,
      aliases
    });
  }

  return result;
}

async function getWikipediaMembers(
  groupName: string,
  wikipediaTitle: string
): Promise<WikipediaMember[]> {
  // Usamos el enlace oficial de Wikidata para
  // evitar seleccionar artículos de otros grupos.
  let title = wikipediaTitle;

  if (!title) {
    const search = await wiki(WIKIPEDIA, {
      action: 'query',
      list: 'search',
      srsearch: `${groupName} K-pop group`,
      srlimit: '5'
    });

    const page = search.query?.search?.find(
      (item: any) =>
        normalize(item.title) === normalize(groupName) ||
        normalize(item.title).startsWith(
          normalize(groupName) + ' ('
        )
    );

    if (!page) return [];

    title = page.title;
  }

  const data = await wiki(WIKIPEDIA, {
    action: 'parse',
    page: title,
    redirects: '1',
    prop: 'sections'
  });

  const sections = data.parse?.sections || [];

  const memberSections = sections.filter(
    (section: any) =>
      /^(members|current members|member profiles|members and subunits)$/i
        .test(section.line.trim())
  );

  const found: WikipediaMember[] = [];

  for (const section of memberSections) {
    const content = await wiki(WIKIPEDIA, {
      action: 'parse',
      page: title,
      section: section.index,
      prop: 'text'
    });

    const html = content.parse?.text?.['*'];

    if (!html) continue;

    const doc = new DOMParser().parseFromString(
      html,
      'text/html'
    );

    doc.querySelectorAll(
      'sup, .reference, .mw-editsection'
    ).forEach(element => element.remove());

    // Eliminar subsecciones de antiguos integrantes.
    const headings = Array.from(
      doc.querySelectorAll('h2, h3, h4, h5')
    );

    for (const heading of headings) {
      if (
        !/former members|past members|former lineup/i
          .test(heading.textContent || '')
      ) {
        continue;
      }

      const wrapper = heading.closest('.mw-heading');
      const start = wrapper || heading;
      const level = Number(heading.tagName.slice(1));

      let next = start.nextElementSibling;

      while (next) {
        const nextHeading =
          next.matches('h2,h3,h4,h5')
            ? next
            : next.querySelector('h2,h3,h4,h5');

        if (
          nextHeading &&
          Number(nextHeading.tagName.slice(1)) <= level
        ) {
          break;
        }

        const following = next.nextElementSibling;
        next.remove();
        next = following;
      }

      start.remove();
    }

    const tableMembers: WikipediaMember[] = [];

    for (const table of Array.from(
      doc.querySelectorAll<HTMLTableElement>(
        'table.wikitable'
      )
    )) {
      tableMembers.push(
        ...extractWikipediaTable(table)
      );
    }

    if (tableMembers.length) {
      found.push(...tableMembers);
      continue;
    }

    // Alternativa para artículos que utilizan listas.
    const items = doc.querySelectorAll(
      '.mw-parser-output > ul > li, ' +
      '.mw-parser-output > ol > li'
    );

    for (const item of Array.from(items)) {
      if (item.querySelector('ul, ol')) continue;

      const raw = item.textContent || '';

      const name = cleanMemberName(
        raw.split(' – ')[0]
          .split(' — ')[0]
      );

      if (!validMemberName(name)) continue;

      const aliases = (
        raw.match(/\(([^)]+)\)/g) || []
      ).map(value => value.slice(1, -1));

      found.push({
        name,
        aliases
      });
    }
  }

  const unique = new Map<string, WikipediaMember>();

  for (const member of found) {
    const key = normalize(member.name);
    const previous = unique.get(key);

    unique.set(key, {
      name: member.name,
      aliases: uniqueStrings([
        ...(previous?.aliases || []),
        ...member.aliases
      ])
    });
  }

  return [...unique.values()];
}

// ========================================
// UNIFICACIÓN DE FUENTES
// ========================================

function mergeMembers(
  wikidata: Member[],
  wikipedia: WikipediaMember[]
): Member[] {
  if (!wikipedia.length) {
    return wikidata;
  }

  const merged: Member[] = [];
  const usedIds = new Set<string>();

  for (const wikiMember of wikipedia) {
    const wikiNames = [
      wikiMember.name,
      ...wikiMember.aliases
    ].map(normalize);

    const matches = wikidata.filter(member =>
      !usedIds.has(member.id) &&
      [member.name, ...member.aliases]
        .map(normalize)
        .some(name => wikiNames.includes(name))
    );

    // Solo fusionar cuando la coincidencia es única.
    const match =
      matches.length === 1 ? matches[0] : undefined;

    if (match) {
      usedIds.add(match.id);

      merged.push({
        ...match,

        // Priorizar el nombre del listado de Wikipedia.
        name: wikiMember.name,

        aliases: uniqueStrings([
          match.name,
          ...match.aliases,
          ...wikiMember.aliases
        ]).filter(
          alias =>
            normalize(alias) !==
            normalize(wikiMember.name)
        ),

        source: 'Wikipedia + Wikidata'
      });

    } else {
      merged.push({
        id: `wiki-${normalize(wikiMember.name)}`,
        name: wikiMember.name,
        aliases: wikiMember.aliases,
        images: [],
        directFiles: [],
        source: 'Wikipedia'
      });
    }
  }

  // No eliminar integrantes exclusivos de Wikidata.
  for (const member of wikidata) {
    if (!usedIds.has(member.id)) {
      merged.push(member);
    }
  }

  return merged;
}

// ========================================
// ALGORITMO DE CONFIANZA
// ========================================

function calculateConfidence(
  photo: Photo,
  member: Member,
  groupAliases: string[],
  allMembers: Member[]
): number {
  const text = normalize(photo.title);

  if (
    /group photo|all members|collage|wallpaper|logo|album cover/i
      .test(text)
  ) {
    return 0;
  }

  const otherMember = allMembers.some(other =>
    other.id !== member.id &&
    normalize(other.name) !== normalize(member.name) &&
    containsName(text, other.name)
  );

  // Evitar fotografías con varios integrantes
  // mencionados en los metadatos.
  if (otherMember) {
    return 0;
  }

  if (photo.provider === 'Wikidata') {
    return 100;
  }

  const matchesMember = [
    member.name,
    ...member.aliases
  ].some(name =>
    containsName(text, name)
  );

  const matchesGroup = groupAliases.some(group =>
    containsName(text, group)
  );

  // Evitar homónimos de otros grupos.
  if (!matchesMember || !matchesGroup) {
    return 0;
  }

  let score = 80;

  if (/portrait|solo|profile|headshot/i.test(text)) {
    score += 10;
  }

  return Math.min(100, score);
}

// ========================================
// PROVEEDOR: WIKIMEDIA COMMONS
// ========================================

async function searchWikimedia(
  query: string
): Promise<Photo[]> {
  const data = await wiki(COMMONS, {
    action: 'query',
    generator: 'search',
    gsrsearch: query,
    gsrnamespace: '6',
    gsrlimit: '15',
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    iiurlwidth: '700'
  });

  return (
    Object.values(data.query?.pages || {}) as any[]
  ).flatMap(page => {
    const info = page.imageinfo?.[0];

    if (!info?.mime?.startsWith('image/')) {
      return [];
    }

    if (info.mime === 'image/svg+xml') {
      return [];
    }

    if (info.width < 150 || info.height < 150) {
      return [];
    }

    return [{
      url: info.thumburl || info.url,
      source: info.descriptionurl,
      title: page.title.replace(/^File:/, ''),
      provider: 'Wikimedia',
      confidence: 0
    }];
  });
}

// ========================================
// PROVEEDOR: WIKIDATA DIRECTO
// ========================================

async function getDirectImages(
  filenames: string[]
): Promise<Photo[]> {
  if (!filenames.length) return [];

  const data = await wiki(COMMONS, {
    action: 'query',
    titles: filenames
      .slice(0, 10)
      .map(name => `File:${name}`)
      .join('|'),
    prop: 'imageinfo',
    iiprop: 'url|mime',
    iiurlwidth: '700'
  });

  return (
    Object.values(data.query?.pages || {}) as any[]
  ).flatMap(page => {
    const info = page.imageinfo?.[0];

    if (
      !info?.mime?.startsWith('image/') ||
      info.mime === 'image/svg+xml'
    ) {
      return [];
    }

    return [{
      url: info.thumburl || info.url,
      source: info.descriptionurl,
      title: page.title,
      provider: 'Wikidata',
      confidence: 100
    }];
  });
}

// ========================================
// PROVEEDOR: OPENVERSE
// ========================================

async function searchOpenverse(
  query: string
): Promise<Photo[]> {
  const data = await request(OPENVERSE, {
    q: query,
    page_size: '15'
  });

  return (data.results || [])
    .filter((image: any) =>
      image.thumbnail || image.url
    )
    .map((image: any) => ({
      url: image.thumbnail || image.url,
      source: image.foreign_landing_url || image.url,
      title: [
        image.title,
        ...(image.tags || [])
          .map((tag: any) => tag.name)
      ].filter(Boolean).join(' '),
      provider: 'Openverse',
      confidence: 0
    }));
}

// ========================================
// PROVEEDOR: GOOGLE IMAGES
// ========================================

async function searchExternal(
  query: string
): Promise<Photo[]> {
  const data = await request(EXTERNAL_API, {
    q: query
  });

  return (data.images || [])
    .filter((image: any) => image.url)
    .map((image: any) => ({
      url: image.url,
      source: image.source || image.url,
      title: image.title || '',
      provider: image.provider || 'Google Images',
      confidence: 0
    }));
}

// ========================================
// RECOPILACIÓN DE FOTOGRAFÍAS
// ========================================

async function collectImages(
  member: Member,
  group: string,
  groupAliases: string[],
  allMembers: Member[],
  externalAvailable: boolean
): Promise<Photo[]> {
  const names = uniqueStrings([
    member.name,
    ...member.aliases
  ]);

  const queries = uniqueStrings([
    `${member.name} ${group}`,
    ...names.slice(1, 4)
      .map(name => `${name} ${group}`)
  ]);

  const tasks: Promise<Photo[]>[] = [
    getDirectImages(member.directFiles)
  ];

  if (CONFIG.useWikimedia) {
    for (const query of queries) {
      tasks.push(searchWikimedia(query));
    }
  }

  if (CONFIG.useOpenverse) {
    tasks.push(searchOpenverse(queries[0]));
  }

  const candidates: Photo[] = [];

  const results = await Promise.allSettled(tasks);

  for (const result of results) {
    if (result.status === 'fulfilled') {
      candidates.push(...result.value);
    } else {
      console.warn(
        'Error de proveedor:',
        member.name,
        result.reason
      );
    }
  }

  function rankPhotos(): Photo[] {
    const unique = new Map<string, Photo>();

    for (const photo of candidates) {
      if (!photo.url?.startsWith('https://')) {
        continue;
      }

      const confidence = calculateConfidence(
        photo,
        member,
        groupAliases,
        allMembers
      );

      if (confidence < CONFIG.minimumConfidence) {
        continue;
      }

      const previous = unique.get(photo.url);

      if (
        !previous ||
        previous.confidence < confidence
      ) {
        unique.set(photo.url, {
          ...photo,
          confidence
        });
      }
    }

    return [...unique.values()]
      .sort((a, b) => b.confidence - a.confidence);
  }

  // Consultar Google solamente si no hay
  // suficientes resultados de las fuentes libres.
  if (
    CONFIG.useExternalProvider &&
    externalAvailable &&
    rankPhotos().length < CONFIG.imagesPerMember
  ) {
    try {
      candidates.push(
        ...await searchExternal(
          `${group} ${member.name} kpop`
        )
      );
    } catch (error) {
      console.warn(
        'Google Images:',
        member.name,
        error
      );
    }
  }

  const accepted = rankPhotos()
    .slice(0, CONFIG.imagesPerMember);

  console.log('Fotografías:', member.name, {
    found: candidates.length,
    accepted: accepted.length,
    providers: accepted.map(photo => photo.provider)
  });

  return accepted;
}

// ========================================
// COMPONENTE ANGULAR
// ========================================

@Component({
  selector: 'app-root',
  standalone: true,

  template: `
    <header>
      <span class="logo">✦ IDOLQUIZ</span>
      <span class="muted">
        K-pop / práctica visual
      </span>
    </header>

    <main>
      <h1>¿Quién es quién?</h1>

      <p class="muted">
        Aprende los nombres de tus integrantes favoritos.
      </p>

      <section class="panel">
        <form
          (submit)="$event.preventDefault(); search()"
        >
          <label>Busca un grupo</label>

          <div class="line">
            <input
              #groupInput
              [value]="query()"
              (input)="query.set(groupInput.value)"
              placeholder="tripleS, TWICE, aespa..."
              required
            />

            <button [disabled]="busy()">
              Buscar
            </button>
          </div>
        </form>

        @if (busy()) {
          <p role="status">{{ status() }}</p>
        }

        @if (error()) {
          <p class="error">{{ error() }}</p>
        }

        @for (hit of hits(); track hit.id) {
          <button
            class="result"
            [disabled]="busy()"
            (click)="load(hit)"
          >
            <b>{{ hit.label }}</b>
            <small>{{ hit.description }}</small>
          </button>
        }
      </section>

      @if (members().length) {
        <section class="panel">
          <h2>{{ group() }}</h2>

          <p class="muted">
            {{ members().length }} integrantes ·
            {{ pool().length }} fotografías
          </p>

          <p>
            Wikidata: {{ wikidataCount() }} integrantes
            <br>
            Wikipedia: {{ wikipediaCount() }} integrantes
            <br>
            Con fotografías: {{ coveredMembers() }}
            / {{ members().length }}
          </p>

          @if (!busy() && pool().length === 0) {
            <p class="error">
              No se encontraron fotografías válidas.
              Comprueba la consola y los proveedores.
            </p>
          }

          @if (
            !busy() &&
            coveredMembers() < members().length
          ) {
            <p class="muted">
              Algunos integrantes no tienen fotografías
              suficientes para aparecer como pregunta.
            </p>
          }

          <details>
            <summary>
              Información de recopilación
            </summary>

            @for (member of members(); track member.id) {
              <p>
                <b>{{ member.name }}</b>:
                {{ member.images.length }} fotos
                <small> · {{ member.source }}</small>
              </p>
            }
          </details>

          <p class="muted">
            Google Images:
            {{ externalAvailable()
              ? 'Disponible'
              : 'No conectado' }}
          </p>

          <div class="line">
            <button
              [disabled]="busy() || pool().length === 0"
              (click)="start()"
            >
              Iniciar test
            </button>

            <button
              class="secondary"
              [disabled]="!!current()"
              (click)="mode.set(
                mode() === 'choice'
                  ? 'write'
                  : 'choice'
              )"
            >
              {{ mode() === 'choice'
                ? 'Modo opciones'
                : 'Modo escrito' }}
            </button>
          </div>
        </section>
      }

      @if (current(); as question) {
        <section class="panel quiz">

          <div class="line">
            <b>
              Pregunta {{ index() + 1 }} /
              {{ questions().length }}
            </b>

            <span>{{ score() }} aciertos</span>
          </div>

          <img
            class="hero"
            [src]="question.photo.url"
            alt="Identifica al integrante"
            referrerpolicy="no-referrer"
            (error)="skip()"
          />

          <h2>¿Quién aparece en la foto?</h2>

          @if (mode() === 'choice') {
            <div class="options">

              @for (
                member of options();
                track member.id
              ) {
                <button
                  [disabled]="answered()"
                  [class.correct]="
                    answered() &&
                    member.id === current()?.member?.id
                  "
                  [class.incorrect]="
                    answered() &&
                    selectedAnswer() === member.name &&
                    member.id !== current()?.member?.id
                  "
                  (click)="answer(member.name)"
                >
                  {{ member.name }}
</button>
              }

            </div>
          } @else {
            <form
              (submit)="$event.preventDefault();
                        answer(guess())"
            >
              <div class="line">
                <input
                  #guessInput
                  [value]="guess()"
                  (input)="guess.set(guessInput.value)"
                  [disabled]="answered()"
                  placeholder="Nombre artístico"
                  autocomplete="off"
                />

                <button [disabled]="answered()">
                  Comprobar
                </button>
              </div>
            </form>
          }

          @if (answered()) {
            <p>{{ feedback() }}</p>

            <p class="muted">
              Fuente: {{ question.photo.provider }} ·
              Puntuación:
              {{ question.photo.confidence }}/100
            </p>

            <p>
              <a
                [href]="question.photo.source"
                target="_blank"
                rel="noopener noreferrer"
              >
                Consultar fotografía original
              </a>
            </p>

            <button (click)="next()">
              Siguiente
            </button>
          }

          <p>
            <button
              class="secondary"
              (click)="reject()"
            >
              Reportar fotografía incorrecta
            </button>
          </p>
        </section>
      }

      @if (finished()) {
        <section class="panel">
          <h2>Test completado</h2>

          <h1>{{ score() }} / {{ total() }}</h1>

          <button (click)="start()">
            Volver a jugar
          </button>
        </section>
      }

      <footer>
        Wikipedia · Wikidata · Wikimedia Commons ·
        Openverse · Google Images.
        Las asociaciones automáticas pueden contener
        errores.
      </footer>
    </main>
  `
})
class App {
  query = signal('');
  hits = signal<Hit[]>([]);
  busy = signal(false);
  status = signal('');
  error = signal('');
  group = signal('');

  members = signal<Member[]>([]);

  wikidataCount = signal(0);
  wikipediaCount = signal(0);

  rejected = signal<string[]>([]);
  externalAvailable = signal(false);

  mode = signal<'choice' | 'write'>('choice');

  questions = signal<Question[]>([]);
  index = signal(0);
  score = signal(0);
  total = signal(0);

  answered = signal(false);
  selectedAnswer = signal<string | null>(null);
  feedback = signal('');
  finished = signal(false);
  guess = signal('');

  options = signal<Member[]>([]);

  current = computed(
    () => this.questions()[this.index()]
  );

  pool = computed(() => {
    const candidates = this.members()
      .flatMap(member =>
        member.images
          .filter(photo =>
            !this.rejected().includes(photo.url)
          )
          .map(photo => ({ member, photo }))
      );

    const owners = new Map<string, Set<string>>();

    for (const candidate of candidates) {
      const ids =
        owners.get(candidate.photo.url) ||
        new Set<string>();

      ids.add(candidate.member.id);

      owners.set(candidate.photo.url, ids);
    }

    return candidates.filter(candidate =>
      owners.get(candidate.photo.url)?.size === 1
    );
  });

  coveredMembers = computed(() =>
    new Set(
      this.pool().map(
        question => question.member.id
      )
    ).size
  );

  constructor() {
    try {
      this.rejected.set(
        JSON.parse(
          localStorage.getItem('idolquiz-rejected')
          || '[]'
        )
      );
    } catch { }

    this.checkExternalProvider();
  }

  async checkExternalProvider() {
    try {
      const response = await fetch(
        `${API_BASE}/health`,
        {
          signal: AbortSignal.timeout(60000)
        }
      );

      const data = await response.json();

      this.externalAvailable.set(
        response.ok && data.available === true
      );

    } catch {
      this.externalAvailable.set(false);
    }
  }

  async search() {
    if (!this.query().trim()) return;

    this.busy.set(true);
    this.error.set('');
    this.hits.set([]);
    this.status.set('Buscando grupos...');

    try {
      const data = await wiki(WIKIDATA, {
        action: 'wbsearchentities',
        search: this.query().trim(),
        language: 'en',
        limit: '10'
      });

      this.hits.set(data.search || []);

      if (!this.hits().length) {
        this.error.set(
          'No se encontraron resultados.'
        );
      }

    } catch (error) {
      this.error.set(String(error));

    } finally {
      this.busy.set(false);
    }
  }

  async load(hit: Hit) {
    this.busy.set(true);
    this.error.set('');
    this.members.set([]);
    this.questions.set([]);
    this.finished.set(false);

    this.wikidataCount.set(0);
    this.wikipediaCount.set(0);

    this.group.set(hit.label);
    this.hits.set([]);

    await this.checkExternalProvider();

    try {
      // FASE 1: Wikidata
      this.status.set(
        'Consultando integrantes en Wikidata...'
      );

      let wdMembers: Member[] = [];
      let wikipediaTitle = '';
      let groupAliases = [hit.label];

      try {
        const result = await getWikidataMembers(hit.id);

        wdMembers = result.members;
        wikipediaTitle = result.wikipediaTitle;

        groupAliases = uniqueStrings([
          hit.label,
          ...result.groupAliases
        ]);

      } catch (error) {
        console.warn('Error de Wikidata:', error);
      }

      this.wikidataCount.set(wdMembers.length);

      // FASE 2: Wikipedia
      let wikiMembers: WikipediaMember[] = [];

      if (CONFIG.useWikipedia) {
        this.status.set(
          'Contrastando integrantes con Wikipedia...'
        );

        try {
          wikiMembers = await getWikipediaMembers(
            hit.label,
            wikipediaTitle
          );

        } catch (error) {
          console.warn('Error de Wikipedia:', error);
        }
      }

      this.wikipediaCount.set(wikiMembers.length);

      // FASE 3: Unificar fuentes
      const members = mergeMembers(
        wdMembers,
        wikiMembers
      );

      console.log('Comparación de fuentes', {
        group: hit.label,
        wikidata: wdMembers.map(
          member => member.name
        ),
        wikipedia: wikiMembers.map(
          member => member.name
        ),
        merged: members.map(
          member => member.name
        ),
        total: members.length
      });

      if (!members.length) {
        throw new Error(
          'No se encontraron integrantes en las fuentes.'
        );
      }

      // Mostrar todos los integrantes desde el inicio.
      this.members.set([...members]);

      // FASE 4: Buscar fotografías.
      // Se hace después de unificar la lista.
      for (let i = 0; i < members.length; i++) {
        const member = members[i];

        this.status.set(
          `Buscando fotografías de ${member.name} ` +
          `(${i + 1}/${members.length})...`
        );

        try {
          member.images = await collectImages(
            member,
            hit.label,
            groupAliases,
            members,
            this.externalAvailable()
          );

        } catch (error) {
          console.warn(
            'Error buscando imágenes:',
            member.name,
            error
          );
        }

        this.members.set([...members]);
      }

    } catch (error) {
      this.error.set(String(error));

    } finally {
      this.busy.set(false);
    }
  }

  start() {
    const available = this.pool();

    if (!available.length) return;

    const buckets = shuffle(this.members())
      .map(member =>
        shuffle(
          available.filter(question =>
            question.member.id === member.id
          )
        )
      );

    const selected: Question[] = [];

    while (
      selected.length < CONFIG.questionsPerTest &&
      buckets.some(bucket => bucket.length)
    ) {
      for (const bucket of buckets) {
        const question = bucket.shift();

        if (question) {
          selected.push(question);
        }

        if (
          selected.length >= CONFIG.questionsPerTest
        ) {
          break;
        }
      }
    }

    this.questions.set(shuffle(selected));
    this.total.set(selected.length);
    this.index.set(0);
    this.score.set(0);
    this.finished.set(false);

    this.prepare();
  }

  prepare() {
    this.answered.set(false);
    this.feedback.set('');
    this.guess.set('');
    this.selectedAnswer.set(null);

    const question = this.current();

    if (!question) return;

    const alternatives = shuffle(
      this.members().filter(member =>
        member.id !== question.member.id &&
        normalize(member.name) !==
        normalize(question.member.name)
      )
    ).slice(0, 3);

    this.options.set(
      shuffle([
        question.member,
        ...alternatives
      ])
    );
  }

  answer(value: string) {
    const question = this.current();

    if (!question || this.answered()) return;

    this.selectedAnswer.set(value);

    const validNames = [
      question.member.name,
      ...question.member.aliases
    ].map(normalize);

    const correct =
      this.mode() === 'choice'
        ? normalize(value) ===
        normalize(question.member.name)
        : validNames.includes(normalize(value));

    if (correct) {
      this.score.update(score => score + 1);
    }

    this.feedback.set(
      correct
        ? '¡Correcto!'
        : `Respuesta: ${question.member.name}`
    );

    this.answered.set(true);
  }

  next() {
    this.index.update(index => index + 1);

    if (!this.current()) {
      this.finished.set(true);
      return;
    }

    this.prepare();
  }

  skip() {
    if (!this.current()) return;

    if (
      this.answered() &&
      this.feedback() === '¡Correcto!'
    ) {
      this.score.update(score => score - 1);
    }

    this.total.update(
      total => Math.max(0, total - 1)
    );

    this.next();
  }

  reject() {
    const question = this.current();

    if (!question) return;

    this.rejected.update(values => [
      ...new Set([
        ...values,
        question.photo.url
      ])
    ]);

    try {
      localStorage.setItem(
        'idolquiz-rejected',
        JSON.stringify(this.rejected())
      );
    } catch { }

    this.skip();
  }
}

bootstrapApplication(App).catch(console.error);
