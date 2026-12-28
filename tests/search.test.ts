// 段階 8: 全文検索・用語集・公式集。
import { describe, expect, it } from "vitest";
import { normalize, normalizeWithMap, tokenize } from "../src/search/normalize";
import { SearchIndex, highlight, htmlToText } from "../src/search/engine";
import { buildCorpus } from "../src/search/corpus";
import { rawSources } from "../src/search/sources";
import { splitTerm, termKeys, termRegex } from "../src/search/glossary";
import { CORE_TERMS } from "../src/search/glossaryData";
import { FORMULAS, evalFormula, fmtNum } from "../src/search/formulas";
import { TEXTBOOK_TITLES } from "../src/learn/textbookTitles";

describe("normalisation", () => {
  it("folds width, case and katakana", () => {
    expect(normalize("ＦＩＬＬＥＴ")).toBe("fillet");
    expect(normalize("ﾎﾞﾙﾄ")).toBe(normalize("ボルト"));
    expect(normalize("ボルト")).toBe("ぼると");
    expect(normalize("  Ｍ６　ボルト ")).toBe("m6 ぼると");
  });
  it("maps normalised positions back to the source", () => {
    const { text, map } = normalizeWithMap("ABｶﾞ軸");
    expect(text).toBe("abが軸");
    expect(map[text.indexOf("軸")]).toBe(4);
  });
  it("tokenizes Japanese into bigrams and latin into words", () => {
    expect(tokenize(normalize("座屈荷重"))).toEqual(["座屈", "屈荷", "荷重"]);
    expect(tokenize("m6 ぼると")).toEqual(["m6", "ぼる", "ると"]);
    expect(tokenize("軸")).toEqual(["軸"]);
  });
  it("highlights matches regardless of script", () => {
    expect(highlight("ボルトとﾎﾞﾙﾄ", ["ぼると"])).toBe("<mark>ボルト</mark>と<mark>ﾎﾞﾙﾄ</mark>");
    expect(htmlToText('<div class="tb-math">\\sigma = \\dfrac{F}{A}</div><b>x</b>&lt;y')).toBe("= F A x <y");
  });
});

describe("ranking", () => {
  const idx = new SearchIndex([
    { id: "a", type: "textbook", title: "座屈", body: "細長い柱は圧縮で座屈する。" },
    { id: "b", type: "textbook", title: "応力", headings: "座屈との違い", body: "応力とひずみ。" },
    { id: "c", type: "textbook", title: "疲労", body: "座屈ではなく疲労。屈曲の荷重。" },
    { id: "d", type: "help", title: "Fillet", body: "edges" },
  ]);
  it("title > headings > body", () => {
    expect(idx.search("座屈").map((h) => h.doc.id)).toEqual(["a", "b", "c"]);
  });
  it("filters by type and prefix-matches latin words", () => {
    expect(idx.search("fil").map((h) => h.doc.id)).toEqual(["d"]);
    expect(idx.search("座屈", { types: ["help"] })).toEqual([]);
  });
  it("snippet marks the hit", () => {
    expect(idx.search("圧縮")[0].snippet).toContain("<mark>圧縮</mark>");
  });
});

describe("full corpus", () => {
  const c = buildCorpus(rawSources());
  const top = (q: string, type?: "textbook" | "help" | "lesson") => c.index.search(q, { types: type ? [type] : undefined, limit: 5 }).map((h) => h.doc.id);
  it(
    "returns the expected article for sample queries",
    () => {
      expect(c.index.size).toBeGreaterThan(800);
      expect(top("座屈", "textbook")[0]).toBe("buckling");
      expect(top("軸受 寿命", "textbook")).toContain("bearings");
      expect(top("はめあい", "textbook")).toContain("tolerance");
      expect(top("ボールねじ", "textbook")[0]).toBe("screws-power");
      expect(top("フィレット", "help")).toContain("fillet");
      expect(top("ﾎﾞｰﾙﾈｼﾞ", "textbook")[0]).toBe("screws-power");
    },
    60000,
  );
  it("answers each query in under 50 ms", () => {
    for (const q of ["たわみ", "応力集中", "fillet", "軸", "M6 ボルト", "固有振動数", "抜き勾配"]) {
      const t0 = performance.now();
      c.index.search(q);
      expect(performance.now() - t0).toBeLessThan(50);
    }
  });
  it("glossary has 150+ core terms with readings, and links to chapters that use them", () => {
    expect(CORE_TERMS.length).toBeGreaterThanOrEqual(150);
    for (const [term, reading, en, field, desc] of CORE_TERMS) expect(term && reading && en && field && desc, term).toBeTruthy();
    expect(c.glossary.length).toBeGreaterThan(200);
    const zak = c.glossary.find((t) => t.term === "座屈")!;
    expect(zak.chapters).toContain("buckling");
    for (const t of c.glossary) for (const ch of t.chapters) expect(TEXTBOOK_TITLES[ch], ch).toBeTruthy();
    const young = c.glossary.find((t) => t.id === normalize("ヤング率"))!;
    expect(young.aliases).toContain("縦弾性係数");
  });
  it("term keys find terms in text (latin with word boundaries)", () => {
    expect(splitTerm("ヤング率 (縦弾性係数)")).toEqual({ main: "ヤング率", aliases: ["縦弾性係数"] });
    const keys = termKeys(c.glossary);
    const re = termRegex(keys);
    const found = [..."片持ちはりのたわみと断面二次モーメント".matchAll(re)].map((m) => m[0]);
    expect(found).toContain("たわみ");
    expect(found).toContain("断面二次モーメント");
    expect([..."STEPPER".matchAll(re)].map((m) => m[0])).not.toContain("STEP");
  });
  it("collects the textbook's display formulas", () => {
    expect(c.textFormulas.length).toBeGreaterThan(150);
    expect(c.textFormulas.some((f) => f.field === "材料力学")).toBe(true);
  });
});

describe("formula calculators", () => {
  const f = (id: string) => FORMULAS.find((x) => x.id === id)!;
  it("every formula links to an existing chapter and evaluates its example", () => {
    for (const x of FORMULAS) {
      expect(TEXTBOOK_TITLES[x.chapter], `${x.id} → ${x.chapter}`).toBeTruthy();
      if (x.calc) expect(evalFormula(x), x.id).not.toBeNull();
    }
    expect(FORMULAS.length).toBeGreaterThanOrEqual(30);
  });
  it("numeric checks", () => {
    expect(evalFormula(f("axial-stress"), { F: 10000, A: 100 })).toBe(100);
    expect(evalFormula(f("cantilever-deflection"), { F: 100, L: 200, E: 206000, I: 106667 })).toBeCloseTo(0.01214, 4);
    expect(evalFormula(f("torsion-stress"), { T: 100000, d: 20 })).toBeCloseTo(63.66, 2);
    expect(evalFormula(f("euler-buckling"), { E: 206000, I: 7854, K: 1, L: 1000 })).toBeCloseTo(15968, 0);
    expect(evalFormula(f("bearing-life"), { C: 13500, P: 2000 })).toBeCloseTo(307.5, 1);
    expect(evalFormula(f("natural-frequency"), { k: 100000, m: 10 })).toBeCloseTo(15.92, 2);
    expect(evalFormula(f("tol-rss"), { t1: 0.3, t2: 0.4, t3: 0 })).toBeCloseTo(0.5, 9);
    expect(evalFormula(f("cylinder-force"), { p: 0.5, D: 40 })).toBeCloseTo(628.3, 1);
    expect(evalFormula(f("cutting-speed"), { D: 10, n: 3000 })).toBeCloseTo(94.25, 2);
    expect(fmtNum(0.012138)).toBe("0.01214");
    expect(fmtNum(1.5e7)).toBe("1.500e+7");
  });
});
