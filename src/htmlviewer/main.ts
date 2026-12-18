// 1 ファイル HTML ビューア: runtime entry (built by scripts/vite-htmlviewer-plugin.mjs, inlined in
// the exported file). Reads the clear header, checks the expiry date, asks for the password when
// the data is encrypted, decrypts / unpacks with WebCrypto + DecompressionStream and starts the viewer.
// Display meshes only: no kernel, no WASM, no network.
import { decodeMeshes } from "../io/meshCodec";
import { isExpired, openDocument, viewerFeatures, type HvMeta } from "./payload";
import { CSS } from "./style";
import { Viewer } from "./ui";

interface Hook {
  ready: boolean;
  phase: string;
  viewer?: Viewer;
  features?: ReturnType<typeof viewerFeatures>;
  error?: string;
}
const hook: Hook = { ready: false, phase: "boot" };
(window as unknown as { hv: Hook }).hv = hook;

const style = document.createElement("style");
style.textContent = CSS;
document.head.appendChild(style);

function gate(title: string, body: (Node | string)[]): HTMLElement {
  document.getElementById("hv-boot")?.remove();
  document.querySelector(".hv-gate")?.remove();
  const g = document.createElement("div");
  g.className = "hv-gate";
  const card = document.createElement("div");
  card.className = "hv-card";
  const h = document.createElement("h1");
  h.textContent = title;
  card.append(h, ...body);
  g.appendChild(card);
  document.body.appendChild(g);
  return g;
}

const text = (t: string) => {
  const p = document.createElement("p");
  p.textContent = t;
  return p;
};

async function start(meta: HvMeta, data: string, password: string) {
  const { doc, bin } = await openDocument(meta, data, password);
  if (isExpired(doc.expires)) return expired(doc.expires!, meta.title);
  document.querySelector(".hv-gate")?.remove();
  document.getElementById("hv-boot")?.remove();
  document.title = doc.title;
  hook.viewer = new Viewer(doc, decodeMeshes(bin));
  hook.features = hook.viewer.feats;
  hook.phase = "viewer";
  hook.ready = true;
}

function expired(date: string, title: string) {
  hook.phase = "expired";
  gate(title, [text(`このファイルの有効期限 (${date}) が過ぎたため、表示できません。`), text("必要な場合は、送り主に新しいファイルを依頼してください。")]);
}

function askPassword(meta: HvMeta, data: string) {
  hook.phase = "password";
  const input = document.createElement("input");
  input.type = "password";
  input.autocomplete = "current-password";
  input.setAttribute("aria-label", "パスワード");
  const err = document.createElement("div");
  err.className = "hv-err";
  const ok = document.createElement("button");
  ok.textContent = "開く";
  const submit = async () => {
    ok.disabled = true;
    err.textContent = "確認しています…";
    try {
      await start(meta, data, input.value);
    } catch (e) {
      err.textContent = e instanceof Error ? e.message : String(e);
      hook.error = err.textContent;
      ok.disabled = false;
      input.select();
    }
  };
  ok.onclick = () => void submit();
  input.addEventListener("keydown", (e) => e.key === "Enter" && void submit());
  gate(meta.title, [text("このファイルはパスワードで保護されています。"), input, err, ok]);
  input.focus();
}

async function boot() {
  try {
    const meta = JSON.parse(document.getElementById("hv-meta")!.textContent!) as HvMeta;
    const data = document.getElementById("hv-data")!.textContent!;
    if (isExpired(meta.expires)) return expired(meta.expires!, meta.title);
    if (meta.enc) return askPassword(meta, data);
    await start(meta, data, "");
  } catch (e) {
    hook.phase = "error";
    hook.error = e instanceof Error ? e.message : String(e);
    gate("表示できません", [text(hook.error)]);
  }
}

void boot();
