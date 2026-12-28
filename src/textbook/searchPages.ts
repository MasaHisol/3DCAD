// 座学テキストの 全文検索・用語集・公式集 のページと、本文中の用語リンク (ホバーで説明) と
// 検索語の位置へのジャンプ。索引はワーカー (src/search/worker.ts) が初めての検索で作る。
import { TEXT_GLOSSARY } from "./content";
import { renderMath } from "./math";
import { DOC_TYPE_LABEL, escHtml, type DocType } from "../search/engine";
import { buildGlossary, splitTerm, termKeys, termRegex, type Term } from "../search/glossary";
import { FORMULAS, FORMULA_FIELDS, evalFormula, fmtNum, type Formula } from "../search/formulas";
import { normalizeWithMap, queryWords } from "../search/normalize";
import { searchAll, termLinks, textFormulas } from "../search/client";

let terms: Term[] | null = null;
export const glossaryTerms = () => (terms ??= buildGlossary(TEXT_GLOSSARY));
let keyRe: { re: RegExp; byKey: Map<string, string> } | null = null;
const termById = () => new Map(glossaryTerms().map((t) => [t.id, t]));

const TYPES: DocType[] = ["textbook", "lesson", "exercise", "help", "glossary", "formula"];

/** href of a search hit inside the textbook (lessons / help open in the CAD window). */
function hitHref(type: DocType, id: string, q: string): string | null {
  if (type === "textbook") return `#/c/${encodeURIComponent(id)}?hit=${encodeURIComponent(q)}`;
  if (type === "glossary") return `#/glossary/${encodeURIComponent(id)}`;
  if (type === "formula") return `#/formulas/${encodeURIComponent(id)}`;
  return null;
}

// -------------------------------------------------------------- search ---

export function searchPage(main: HTMLElement, q: string, type: DocType | "", startLesson: (id: string) => void) {
  const filters = [["", "すべて"], ...TYPES.map((t) => [t, DOC_TYPE_LABEL[t]])]
    .map(([t, l]) => `<a class="tb-filter${t === type ? " on" : ""}" data-type="${t}" href="#/search/${encodeURIComponent(q)}${t ? `?t=${t}` : ""}">${l}</a>`)
    .join("");
  main.innerHTML = `<article class="tb-article"><h1>「${escHtml(q)}」の検索結果</h1><div class="tb-filters">${filters}</div><p class="tb-search-stat">索引を準備しています…</p><ul class="tb-hits"></ul></article>`;
  const list = main.querySelector(".tb-hits")!;
  const stat = main.querySelector(".tb-search-stat")!;
  void searchAll(q, type ? [type] : undefined).then((r) => {
    if (!main.isConnected || !list.isConnected) return;
    stat.textContent = r.hits.length ? `${r.hits.length} 件 (${r.size} 文書から ${r.ms.toFixed(1)} ms)` : "一致するものはありません。別の言い方 (ひらがな・英語) でも試してください。";
    list.innerHTML = r.hits
      .map((h) => {
        const href = hitHref(h.doc.type, h.doc.id, q);
        const title = escHtml(h.doc.title);
        const head = href ? `<a href="${href}">${title}</a>` : h.doc.type === "lesson" ? `<button class="tb-linkbtn" data-lesson="${escHtml(h.doc.id)}">${title}</button>` : `<b>${title}</b>`;
        return `<li data-type="${h.doc.type}" data-id="${escHtml(h.doc.id)}"><span class="tb-type tb-type-${h.doc.type}">${DOC_TYPE_LABEL[h.doc.type]}</span>${head}<small>${escHtml(h.doc.sub ?? "")}${h.doc.type === "help" ? " — 3DCAD Studio のヘルプ (F1)" : ""}</small><p>${h.snippet}</p></li>`;
      })
      .join("");
    list.querySelectorAll<HTMLButtonElement>("[data-lesson]").forEach((b) => b.addEventListener("click", () => startLesson(b.dataset.lesson!)));
  });
}

// ------------------------------------------------------------ glossary ---

export function glossaryPage(main: HTMLElement, focus: string) {
  const all = glossaryTerms();
  const fields = [...new Set(all.map((t) => t.field))];
  main.innerHTML = `<article class="tb-article"><h1>用語集</h1><p class="tb-lead">機械設計・製図・材料・加工・解析の用語 ${all.length} 語。読み・英語でも探せます。本文中の<span class="tb-term-demo">点線の用語</span>にカーソルを合わせると説明が出ます。</p>
<div class="tb-gloss-tools"><input class="tb-gloss-q" type="search" placeholder="用語を絞り込み (例: たわみ、bearing)" aria-label="用語を絞り込み"><select class="tb-gloss-field" aria-label="分野"><option value="">すべての分野</option>${fields.map((f) => `<option>${escHtml(f)}</option>`).join("")}</select><span class="tb-gloss-count"></span></div>
<dl class="tb-gloss">${all
    .map(
      (t) =>
        `<div class="tb-gloss-item" id="g-${escHtml(t.id)}" data-field="${escHtml(t.field)}" data-text="${escHtml(`${t.term} ${t.reading} ${t.en} ${t.desc}`.toLowerCase())}"><dt>${escHtml(t.term)}${t.reading ? `<span class="tb-reading">${escHtml(t.reading)}</span>` : ""}${t.en ? `<small>${escHtml(t.en)}</small>` : ""}<span class="tb-field">${escHtml(t.field)}</span></dt><dd>${escHtml(t.desc)}<div class="tb-gloss-links" data-term="${escHtml(t.id)}"></div></dd></div>`,
    )
    .join("")}</dl></article>`;
  const q = main.querySelector<HTMLInputElement>(".tb-gloss-q")!;
  const sel = main.querySelector<HTMLSelectElement>(".tb-gloss-field")!;
  const count = main.querySelector(".tb-gloss-count")!;
  const filter = () => {
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const el of main.querySelectorAll<HTMLElement>(".tb-gloss-item")) {
      const ok = (!sel.value || el.dataset.field === sel.value) && words.every((w) => el.dataset.text!.includes(w));
      el.hidden = !ok;
      if (ok) n++;
    }
    count.textContent = `${n} 語`;
  };
  q.addEventListener("input", filter);
  sel.addEventListener("change", filter);
  filter();
  if (focus) {
    const el = main.querySelector<HTMLElement>(`#g-${CSS.escape(focus)}`);
    if (el) {
      el.classList.add("focus");
      requestAnimationFrame(() => el.scrollIntoView({ block: "center" }));
    }
  }
  void termLinks().then((links) => {
    for (const box of main.querySelectorAll<HTMLElement>(".tb-gloss-links")) {
      const ids = links[box.dataset.term!] ?? [];
      if (ids.length) box.innerHTML = `この用語が出てくる章: ${ids.map((id) => `<a href="#/c/${encodeURIComponent(id)}?hit=${encodeURIComponent(splitTerm(termById().get(box.dataset.term!)?.term ?? "").main)}">${escHtml(titleOf(id))}</a>`).join("、")}`;
    }
  });
}

let titleOf: (id: string) => string = (id) => id;
export function setChapterTitles(f: (id: string) => string) {
  titleOf = f;
}

// ------------------------------------------------------------ formulas ---

function calcHtml(f: Formula) {
  if (!f.calc) return "";
  return `<form class="tb-calc" data-formula="${f.id}" onsubmit="return false">${f.vars
    .map((v) => `<label><span>${escHtml(v.name)}</span><input type="number" step="any" name="${escHtml(v.sym)}" value="${v.def}"><small>${escHtml(v.unit)}</small></label>`)
    .join("")}<output class="tb-calc-out"></output></form>`;
}

export function formulasPage(main: HTMLElement, focus: string) {
  main.innerHTML = `<article class="tb-article"><h1>公式集</h1><p class="tb-lead">座学テキストの代表的な公式を分野別にまとめました。値を入れるとその場で計算できます (単位は各欄のとおり)。下にはテキスト中のすべての数式を章へのリンク付きで載せています。</p>
<div class="tb-gloss-tools"><input class="tb-formula-q" type="search" placeholder="公式を絞り込み (例: たわみ、軸受、Re)" aria-label="公式を絞り込み"></div>
${FORMULA_FIELDS.map((fld) => {
  const fs = FORMULAS.filter((f) => f.field === fld);
  return fs.length
    ? `<section class="tb-formula-field"><h2>${fld}</h2>${fs
        .map(
          (f) =>
            `<div class="tb-formula" id="f-${f.id}" data-text="${escHtml(`${f.name} ${f.field} ${f.vars.map((v) => v.name).join(" ")} ${f.result.name} ${f.tex}`.toLowerCase())}"><h3>${escHtml(f.name)}</h3><div class="tb-math">${escHtml(f.tex)}</div><table class="tb-vars">${f.vars.map((v) => `<tr><td>${escHtml(v.name)}</td><td>${escHtml(v.unit)}</td></tr>`).join("")}<tr class="res"><td>${escHtml(f.result.name)} (結果)</td><td>${escHtml(f.result.unit)}</td></tr></table>${f.note ? `<p class="tb-note">${escHtml(f.note)}</p>` : ""}${calcHtml(f)}<p class="tb-src">出典: <a href="#/c/${f.chapter}">${escHtml(titleOf(f.chapter))}</a></p></div>`,
        )
        .join("")}</section>`
    : "";
}).join("")}
<section class="tb-text-formulas"><h2>テキスト中の数式</h2><p class="tb-search-stat">読み込み中…</p></section></article>`;
  const byId = new Map(FORMULAS.map((f) => [f.id, f]));
  for (const form of main.querySelectorAll<HTMLFormElement>(".tb-calc")) {
    const f = byId.get(form.dataset.formula!)!;
    const out = form.querySelector("output")!;
    const update = () => {
      const vals: Record<string, number> = {};
      for (const inp of form.querySelectorAll<HTMLInputElement>("input")) vals[inp.name] = Number(inp.value);
      const r = evalFormula(f, vals);
      out.textContent = r === null ? "計算できません (値を確認してください)" : `${f.result.sym} = ${fmtNum(r)} ${f.result.unit}`;
    };
    form.addEventListener("input", update);
    update();
  }
  const q = main.querySelector<HTMLInputElement>(".tb-formula-q")!;
  q.addEventListener("input", () => {
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    for (const el of main.querySelectorAll<HTMLElement>(".tb-formula")) el.hidden = !words.every((w) => el.dataset.text!.includes(w));
  });
  renderMath(main);
  if (focus) {
    const el = main.querySelector<HTMLElement>(`#f-${CSS.escape(focus)}`);
    if (el) {
      el.classList.add("focus");
      requestAnimationFrame(() => el.scrollIntoView({ block: "center" }));
    }
  }
  void textFormulas().then((list) => {
    const sec = main.querySelector(".tb-text-formulas");
    if (!sec) return;
    const groups = new Map<string, typeof list>();
    for (const f of list) groups.set(f.field, [...(groups.get(f.field) ?? []), f]);
    sec.innerHTML = `<h2>テキスト中の数式 (${list.length})</h2>${[...groups]
      .map(([fld, fs]) => `<details><summary>${escHtml(fld)} (${fs.length})</summary>${fs.map((f) => `<div class="tb-text-formula"><div class="tb-math">${escHtml(f.tex)}</div><a href="#/c/${encodeURIComponent(f.chapter)}">${escHtml(titleOf(f.chapter))}</a> › ${escHtml(f.section)}</div>`).join("")}</details>`)
      .join("")}`;
    for (const d of sec.querySelectorAll("details")) d.addEventListener("toggle", () => renderMath(d as HTMLElement), { once: true });
  });
}

// ----------------------------------------------- terms in article text ---

const SKIP = "h1,h2,h3,h4,a,button,code,kbd,.tb-math,.tb-m,.katex,[data-widget],.tb-quiz,.tb-term,svg,canvas,mark,summary";

/** Link the first occurrence of each glossary term in the article body to the glossary (hover shows the definition). */
export function annotateTerms(root: HTMLElement): number {
  const ts = glossaryTerms();
  if (!keyRe) {
    const keys = termKeys(ts);
    keyRe = { re: termRegex(keys), byKey: new Map(keys) };
  }
  const byId = termById();
  const done = new Set<string>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  let n = 0;
  for (const node of nodes) {
    const s = node.data;
    keyRe.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let pos = 0;
    const frag = document.createDocumentFragment();
    while ((m = keyRe.re.exec(s))) {
      const id = keyRe.byKey.get(m[0]);
      if (!id || done.has(id)) continue;
      done.add(id);
      const t = byId.get(id)!;
      frag.append(s.slice(pos, m.index));
      const a = document.createElement("a");
      a.className = "tb-term";
      a.href = `#/glossary/${encodeURIComponent(id)}`;
      a.dataset.term = id;
      a.textContent = m[0];
      a.setAttribute("aria-label", `${m[0]}: ${t.desc}`);
      frag.append(a);
      pos = m.index + m[0].length;
      n++;
    }
    if (pos) {
      frag.append(s.slice(pos));
      node.replaceWith(frag);
    }
  }
  return n;
}

let tip: HTMLElement | null = null;
/** One tooltip element for all term links (document-level hover / focus delegation). */
export function installTermTooltips() {
  const show = (a: HTMLElement) => {
    const t = termById().get(a.dataset.term!);
    if (!t) return;
    tip ??= document.body.appendChild(Object.assign(document.createElement("div"), { className: "tb-term-tip", role: "tooltip" }));
    tip.innerHTML = `<b>${escHtml(t.term)}</b>${t.reading ? ` <span>${escHtml(t.reading)}</span>` : ""}${t.en ? ` <i>${escHtml(t.en)}</i>` : ""}<p>${escHtml(t.desc)}</p><small>クリックで用語集へ</small>`;
    const r = a.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - 330, Math.max(8, r.left))}px`;
    tip.style.top = `${r.bottom + 6 + window.scrollY}px`;
    tip.hidden = false;
  };
  const hide = () => tip && (tip.hidden = true);
  for (const ev of ["mouseover", "focusin"] as const)
    document.addEventListener(ev, (e) => {
      const a = (e.target as HTMLElement).closest?.<HTMLElement>(".tb-term");
      if (a) show(a);
      else hide();
    });
  document.addEventListener("scroll", hide, true);
  window.addEventListener("hashchange", hide);
}

// ------------------------------------------------------- jump to a hit ---

/** Mark every occurrence of the query in the article and scroll to the first one. */
export function jumpToHit(root: HTMLElement, q: string): HTMLElement | null {
  const words = queryWords(q);
  if (!words.length) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest(".katex,script,style,[data-widget]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  let first: HTMLElement | null = null;
  for (const node of nodes) {
    const { text, map } = normalizeWithMap(node.data);
    const ranges: [number, number][] = [];
    for (const w of words) for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + w.length)) ranges.push([map[i], map[i + w.length]]);
    if (!ranges.length) continue;
    ranges.sort((a, b) => a[0] - b[0]);
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of ranges) {
      if (a < pos) continue;
      frag.append(node.data.slice(pos, a));
      const mk = document.createElement("mark");
      mk.className = "tb-hit";
      mk.textContent = node.data.slice(a, b);
      frag.append(mk);
      first ??= mk;
      pos = b;
    }
    frag.append(node.data.slice(pos));
    node.replaceWith(frag);
  }
  if (first) {
    // open a collapsed <details> holding the hit (exercise answers)
    first.closest("details")?.setAttribute("open", "");
    first.classList.add("current");
    first.scrollIntoView({ block: "center" });
  }
  return first;
}
