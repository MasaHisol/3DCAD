// 全文検索の正規化と分かち書き (DOM なし、テスト可能)。
// 全角/半角 (NFKC)・英字の大小・カタカナ/ひらがなを同一視し、日本語は文字 bigram、
// 英数字は単語単位のトークンにする。

/** One character → its normalised form (may be empty or several characters). */
export function normChar(c: string): string {
  let s = c.normalize("NFKC").toLowerCase();
  if (s.length === 1) {
    const code = s.charCodeAt(0);
    if (code >= 0x30a1 && code <= 0x30f6) s = String.fromCharCode(code - 0x60);
  } else s = s.replace(/[\u30a1-\u30f6]/g, (k) => String.fromCharCode(k.charCodeAt(0) - 0x60));
  return s;
}

/** Normalised text (whitespace collapsed). */
export function normalize(s: string): string {
  let out = "";
  for (const c of s.normalize("NFKC")) out += normChar(c);
  return out.replace(/\s+/g, " ").trim();
}

/** Normalised text plus, for every output character, the index of the source character. */
export function normalizeWithMap(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i)!;
    // half-width voiced sound marks belong to the preceding kana (ｶﾞ → ガ)
    const w = cp > 0xffff ? 2 : s[i + 1] === "\uff9e" || s[i + 1] === "\uff9f" ? 2 : 1;
    const n = normChar(s.slice(i, i + w));
    for (let k = 0; k < n.length; k++) map.push(i);
    text += n;
    i += w;
  }
  map.push(s.length);
  return { text, map };
}

/** 0 = separator, 1 = Japanese (kana / kanji), 2 = latin / digits / greek. */
export function charClass(c: string): 0 | 1 | 2 {
  const code = c.charCodeAt(0);
  if ((code >= 0x3041 && code <= 0x309f) || code === 0x30fc || code === 0x3005 || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) return 1;
  if ((code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39) || (code >= 0x3b1 && code <= 0x3c9) || (code >= 0xe0 && code <= 0x24f)) return 2;
  return 0;
}

/** Tokens of normalised text: bigrams for Japanese runs (a lone character is a unigram), words for latin runs. */
export function tokenize(norm: string): string[] {
  const out: string[] = [];
  let i = 0;
  const n = norm.length;
  while (i < n) {
    const k = charClass(norm[i]);
    if (!k) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && charClass(norm[j]) === k) j++;
    if (k === 2) out.push(norm.slice(i, j));
    else if (j - i === 1) out.push(norm[i]);
    else for (let p = i; p < j - 1; p++) out.push(norm.slice(p, p + 2));
    i = j;
  }
  return out;
}

/** Query words (normalised, whitespace separated, empty removed). */
export function queryWords(q: string): string[] {
  return normalize(q).split(" ").filter(Boolean);
}
