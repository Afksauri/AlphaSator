export type DictionaryLink = {
  label: string;
  url: string;
};

const defCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateDef(text: string, maxLen: number = 220): string {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen).lastIndexOf(' ');
  return `${text.slice(0, cut > 40 ? cut : maxLen).replace(/[\s,;:.]+$/, '')}…`;
}

export function getDictionaryLinks(
  word: string,
  langCode: string,
  wiktCode: string,
): DictionaryLink[] {
  const encoded = encodeURIComponent(word);
  const links: DictionaryLink[] = [];

  if (langCode === 'ca-valencia' || langCode === 'ca') {
    links.push({ label: 'AVL', url: `https://www.avl.gva.es/lexicval/?paraula=${encoded}` });
    links.push({ label: 'DIEC2', url: `https://dlc.iec.cat/Results?DecEntradaText=${encoded}` });
    links.push({ label: 'DCVB', url: `https://dcvb.iec.cat/results.asp?Word=${encoded}` });
  } else if (langCode === 'es') {
    links.push({ label: 'RAE', url: `https://dle.rae.es/${encoded}` });
  } else if (langCode === 'fr') {
    links.push({ label: 'CNRTL', url: `https://www.cnrtl.fr/definition/${encoded}` });
  } else if (langCode === 'it') {
    links.push({ label: 'Treccani', url: `https://www.treccani.it/vocabolario/${encoded}/` });
  } else if (langCode === 'de') {
    links.push({ label: 'DWDS', url: `https://www.dwds.de/wb/${encoded}` });
  } else if (langCode === 'pt') {
    links.push({ label: 'Priberam', url: `https://dicionario.priberam.org/${encoded}` });
  }

  links.push({
    label: 'Wikt EN',
    url: `https://en.wiktionary.org/wiki/${encoded}`,
  });

  if (wiktCode && wiktCode !== 'en') {
    links.push({
      label: `Wikt ${wiktCode.toUpperCase()}`,
      url: `https://${wiktCode}.wiktionary.org/wiki/${encoded}`,
    });
  }

  return links;
}

export async function fetchLiveDefinition(
  rawWord: string,
  langCode: string,
  langName: string,
  wiktCode: string,
): Promise<string> {
  const word = rawWord.trim();
  if (!word) return '';
  const key = `${langCode}:${word.toLowerCase()}`;
  if (defCache.has(key)) return defCache.get(key) ?? '';
  if (inflight.has(key)) return inflight.get(key)!;

  const task = (async () => {
    const baseLang = langName.split('(')[0].trim().toLowerCase();

    // 1. Try English Wiktionary REST definition endpoint (clean structured JSON, CORS enabled)
    try {
      const resp = await fetch(
        `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      );
      if (resp.ok) {
        const data = (await resp.json()) as Record<
          string,
          Array<{ language?: string; partOfSpeech?: string; definitions?: Array<{ definition?: string }> }>
        >;
        const entries = Object.values(data).flat();
        const matching = entries.find(
          (e) =>
            (e.language ?? '').toLowerCase() === baseLang ||
            (e.language ?? '').toLowerCase().includes(baseLang),
        );
        const target = matching ?? (langCode === 'en' ? entries[0] : undefined);
        const firstDef = target?.definitions?.find((d) => d.definition)?.definition;
        if (firstDef) {
          const clean = truncateDef(
            `${target?.partOfSpeech ? `${target.partOfSpeech}. ` : ''}${stripHtml(firstDef)}`,
          );
          defCache.set(key, clean);
          return clean;
        }
      }
    } catch {
      // Fallback below
    }

    // 2. Fallback to native Wiktionary MediaWiki API with CORS origin=*
    if (wiktCode && wiktCode !== 'en') {
      try {
        const apiUrl = `https://${wiktCode}.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=${encodeURIComponent(word)}`;
        const resp = await fetch(apiUrl);
        if (resp.ok) {
          const data = (await resp.json()) as {
            query?: { pages?: Record<string, { extract?: string; missing?: unknown }> };
          };
          const pages = Object.values(data.query?.pages ?? {});
          const page = pages.find((p) => !('missing' in p) && p.extract);
          if (page?.extract) {
            const lines = page.extract
              .split('\n')
              .map((l) => l.trim())
              .filter((l) => l && !l.startsWith('='));
            if (lines.length > 0) {
              const clean = truncateDef(lines.slice(0, 2).join(' '));
              defCache.set(key, clean);
              return clean;
            }
          }
        }
      } catch {
        // Ignore network errors cleanly
      }
    }

    defCache.set(key, '');
    return '';
  })();

  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}
