import nspell from "nspell";
import type { ExtraDictionary } from "./types";

type Speller = ReturnType<typeof nspell>;
const cache = new Map<string, Speller>();

export const BUILTIN_LANGS: Record<string, string> = { de: "Deutsch", en: "Englisch" };

async function loadSpeller(code: string, extras: ExtraDictionary[]): Promise<Speller | null> {
  if (cache.has(code)) return cache.get(code)!;
  let aff: string, dic: string;
  const extra = extras.find((d) => d.code === code);
  if (extra) {
    ({ aff, dic } = extra);
  } else if (BUILTIN_LANGS[code]) {
    [aff, dic] = await Promise.all([
      fetch(`/dicts/${code}.aff`).then((r) => r.text()),
      fetch(`/dicts/${code}.dic`).then((r) => r.text()),
    ]);
  } else return null;
  const sp = nspell(aff, dic);
  cache.set(code, sp);
  return sp;
}

export function forgetSpeller(code: string) {
  cache.delete(code);
}

export interface SpellIssue {
  word: string;
  suggestions: string[];
}

/** Prüft einen Text gegen alle aktiven Sprachen. Ein Wort gilt als korrekt, wenn eine Sprache es kennt. */
export async function checkText(text: string, langs: string[], extras: ExtraDictionary[]): Promise<SpellIssue[]> {
  const spellers = (await Promise.all(langs.map((l) => loadSpeller(l, extras)))).filter(Boolean) as Speller[];
  if (!spellers.length) return [];
  const words = new Set(
    (text.match(/[\p{L}][\p{L}'’-]*/gu) ?? []).filter((w) => w.length > 1 && !/\d/.test(w)),
  );
  const issues: SpellIssue[] = [];
  for (const w of words) {
    if (spellers.some((s) => s.correct(w))) continue;
    const suggestions = [...new Set(spellers.flatMap((s) => s.suggest(w)))].slice(0, 6);
    issues.push({ word: w, suggestions });
  }
  return issues;
}
