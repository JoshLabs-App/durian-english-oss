import type { CatalogLesson, Lesson, WalkmanManifest } from './types';

let catalogCache: CatalogLesson[] | null = null;
let catalogPromise: Promise<CatalogLesson[]> | null = null;

const lessonCache = new Map<string, Lesson>();
const lessonPromises = new Map<string, Promise<Lesson | null>>();

let listenCache: WalkmanManifest | null = null;
let listenPromise: Promise<WalkmanManifest> | null = null;

let dictCache: Record<string, string> | null = null;
let dictPromise: Promise<Record<string, string>> | null = null;

export function getCatalogSync(): CatalogLesson[] {
  return catalogCache ?? [];
}

export function loadCatalog(): Promise<CatalogLesson[]> {
  if (catalogCache) return Promise.resolve(catalogCache);
  if (!catalogPromise) {
    catalogPromise = fetch('/data/catalog.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<CatalogLesson[]>;
      })
      .then((list) => {
        catalogCache = list;
        return list;
      });
  }
  return catalogPromise;
}

export function loadLesson(id: string): Promise<Lesson | null> {
  const hit = lessonCache.get(id);
  if (hit) return Promise.resolve(hit);
  let p = lessonPromises.get(id);
  if (!p) {
    p = fetch(`/data/lessons/${encodeURIComponent(id)}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Lesson>) : null))
      .then((data) => {
        if (data) lessonCache.set(id, data);
        return data;
      })
      .catch(() => null);
    lessonPromises.set(id, p);
  }
  return p;
}

export function loadWalkmanManifest(): Promise<WalkmanManifest> {
  if (listenCache) return Promise.resolve(listenCache);
  if (!listenPromise) {
    listenPromise = fetch('/data/listen.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<WalkmanManifest>;
      })
      .then((m) => {
        listenCache = m;
        return m;
      });
  }
  return listenPromise;
}

export function loadWordDict(): Promise<Record<string, string>> {
  if (dictCache) return Promise.resolve(dictCache);
  if (!dictPromise) {
    dictPromise = fetch('/data/word-dict.json')
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : {}))
      .then((d) => {
        dictCache = d;
        return d;
      })
      .catch(() => ({}));
  }
  return dictPromise;
}

function lemmas(word: string): string[] {
  const w = word.toLowerCase().replace(/^'+|'+$/g, '');
  const out = [w];
  const push = (s: string) => {
    if (s.length > 2 && !out.includes(s)) out.push(s);
  };
  if (w.endsWith('ies')) push(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) push(w.slice(0, -2));
  if (w.endsWith('s')) push(w.slice(0, -1));
  if (w.endsWith('ed')) {
    push(w.slice(0, -2));
    push(w.slice(0, -1));
    if (w.endsWith('ied')) push(`${w.slice(0, -3)}y`);
  }
  if (w.endsWith('ing')) {
    push(w.slice(0, -3));
    push(`${w.slice(0, -3)}e`);
  }
  if (/([bdfglmnprt])\1(ed|ing)$/.test(w)) push(w.replace(/([bdfglmnprt])\1(ed|ing)$/, '$1'));
  if (w.endsWith('er')) push(w.slice(0, -2));
  if (w.endsWith('ly')) push(w.slice(0, -2));
  return out;
}

export function lookupWordSync(word: string): { key: string; gloss: string } | undefined {
  if (!dictCache) return undefined;
  for (const l of lemmas(word)) {
    const gloss = dictCache[l];
    if (gloss) return { key: l, gloss };
  }
  return undefined;
}

/** 热更包装好后清掉内存里的内容缓存，下次读取走新包（D-324 同款，见 packWatch.ts）。 */
export function resetContentCaches(): void {
  catalogCache = null;
  catalogPromise = null;
  lessonCache.clear();
  lessonPromises.clear();
  listenCache = null;
  listenPromise = null;
  dictCache = null;
  dictPromise = null;
}
