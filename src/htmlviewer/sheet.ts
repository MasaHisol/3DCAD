// HTML viewer: a drawing sheet (SVG captured at export) shown over the viewport with
// wheel zoom and drag pan. The SVG is shown through an <img> (data: URL): no script can run.
export function openSheet(host: HTMLElement, d: { name: string; svg: string }) {
  host.querySelector(".hv-sheet")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "hv-sheet";
  const bar = document.createElement("div");
  bar.className = "hv-sheet-bar";
  const title = document.createElement("b");
  title.textContent = d.name;
  const fit = document.createElement("button");
  fit.textContent = "全体表示";
  const close = document.createElement("button");
  close.textContent = "3D に戻る";
  close.dataset.hv = "sheet-close";
  bar.append(title, fit, close);
  const stage = document.createElement("div");
  stage.className = "hv-sheet-stage";
  const img = document.createElement("img");
  img.alt = d.name;
  // the HTML parser is lenient (e.g. repeated attributes); re-serialise as well-formed XML for <img>
  const el = new DOMParser().parseFromString(d.svg, "text/html").querySelector("svg");
  const xml = el ? new XMLSerializer().serializeToString(el) : d.svg;
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  stage.appendChild(img);
  wrap.append(bar, stage);
  host.appendChild(wrap);
  let k = 1, x = 0, y = 0;
  const apply = () => (img.style.transform = `translate(${x}px,${y}px) scale(${k})`);
  const doFit = () => {
    const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
    k = Math.min(stage.clientWidth / w, stage.clientHeight / h) * 0.95;
    x = (stage.clientWidth - w * k) / 2;
    y = (stage.clientHeight - h * k) / 2;
    apply();
  };
  img.onload = doFit;
  fit.onclick = doFit;
  close.onclick = () => wrap.remove();
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const f = Math.exp(-Math.sign(e.deltaY) * 0.15);
    const px = e.clientX - r.left, py = e.clientY - r.top;
    x = px - (px - x) * f;
    y = py - (py - y) * f;
    k *= f;
    apply();
  }, { passive: false });
  let drag: { x: number; y: number } | null = null;
  stage.addEventListener("pointerdown", (e) => ((drag = { x: e.clientX - x, y: e.clientY - y }), stage.setPointerCapture(e.pointerId)));
  stage.addEventListener("pointermove", (e) => drag && ((x = e.clientX - drag.x), (y = e.clientY - drag.y), apply()));
  stage.addEventListener("pointerup", () => (drag = null));
}
