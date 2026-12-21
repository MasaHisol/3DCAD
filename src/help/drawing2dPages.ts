// 段階 4 図面の表示・比較・3D 図面のヘルプ ページ (src/commands/registry/drawing2d.ts のコマンド)。content.ts が読み込む。
import type { HelpPage } from "./content";

type Page = Omit<HelpPage, "cat">;
export const DRAWING2D_PAGES: Page[] = [
  {
    id: "draw2d-open",
    title: "2D 図面を開く",
    purpose: "PDF・DXF・DWG の図面を 2D ビューアで表示し、拡大縮小と距離の測定をします。PDF は内蔵の pdf.js で表示します (ネットワークは使いません)。",
    steps: [
      "「表示」タブ (閲覧モードでは「ファイル」) の「2D 図面を開く」をクリックし、PDF・DXF・DWG を選びます。ファイルを画面にドロップしても開けます。",
      "ホイールで拡大縮小、ドラッグで移動、「全体表示」(F) で用紙全体に戻ります。複数ページの PDF は ◀ ▶ (PageUp / PageDown) で切り替えます。",
      "「測定」(M) をクリックし、2 点をクリックすると距離 (mm) を表示します。DXF では線の端点・円の中心にスナップします。",
      "距離は用紙上の長さ × 尺度です。「尺度…」で 1:2 などを入力するか、「校正」で寸法の分かっている 2 点をクリックして実際の値を入力すると、以後の測定がその尺度になります。",
      "Esc で測定を終了し、もう一度 Esc で 2D 図面を閉じます。",
    ],
    tips: [
      "PDF の単位はポイント (1 pt = 25.4/72 mm)、DXF は $INSUNITS (なければ mm) です。",
      "DWG は DXF に変換してから表示します。デスクトップ版で「DWG 変換ツールの設定」に ODA File Converter を指定すると自動で変換します。",
      "閲覧モードで DXF を開くと、スケッチとして読み込まずに 2D ビューアで表示します。",
    ],
    related: ["draw2d-compare", "draw2d-dwg", "dw-compare"],
    keywords: ["pdf", "dxf", "dwg", "2d drawing", "measure", "calibrate", "校正", "尺度"],
  },
  {
    id: "draw2d-compare",
    title: "図面の比較 (ファイル)",
    purpose: "改訂前後の 2 つの図面 (PDF・DXF) を同じ用紙尺度で重ね、A だけにある線を赤 (削除)、B だけにある線を緑 (追加)、共通の線を灰色で表示します。",
    steps: [
      "2D 図面を開いた状態で「図面の比較 (ファイル)」をクリックし、比較する図面 (B) を選びます。開いていなければ先に基準 (A) を選びます。",
      "比較パネルの「変更箇所」をクリックすると、その部分に拡大します。",
      "「差分表示の切り替え」で元の図面と差分表示を切り替えます。",
    ],
    tips: ["わずかな位置ずれ (2 画素以内) は変更として扱いません。", "3D モデルの比較は「比較 (ファイル)」を使います。"],
    related: ["draw2d-open", "dw-compare", "compare-open"],
    keywords: ["drawing compare", "overlay", "diff", "差分", "改訂"],
  },
  {
    id: "draw2d-dwg",
    title: "DWG 変換ツールの設定",
    purpose: "DWG を開くときに使う外部の DXF 変換ツールを指定します (デスクトップ版のみ)。DWG は公開仕様がなく、GPL のライブラリも使わないため、変換ツール経由で表示します。",
    steps: [
      "無償の ODA File Converter (Open Design Alliance) をインストールします。",
      "「DWG 変換ツールの設定」→「変換ツールを指定…」で ODAFileConverter の実行ファイルを選びます。",
      "以後、DWG を開くと自動で DXF に変換して 2D ビューアに表示します。",
    ],
    tips: ["ブラウザー版では変換ツールを呼べません。DWG を作った CAD で DXF に保存してから開いてください。"],
    related: ["draw2d-open"],
    keywords: ["dwg", "oda file converter", "teigha"],
  },
  {
    id: "dw-version",
    title: "図面の版を記録",
    purpose: "現在の図面の全シート (線・注記) を版として図面と一緒に保存します。「図面の比較」の基準 (A) になります。",
    steps: ["図面を仕上げたら「図面」タブの「図面の版を記録」をクリックします。", "モデルや寸法を変更した後で「図面の比較」を実行すると、記録した版との違いを表示します。"],
    tips: ["版はファイルに保存されます (シートの画像を含むため、記録するとファイルが少し大きくなります)。", "パーツの「改訂履歴」(モデルの版) とは別に記録します。"],
    related: ["dw-compare", "revisions"],
    keywords: ["version", "revision", "版"],
  },
  {
    id: "dw-compare",
    title: "図面の比較",
    purpose: "記録した図面の版 (A) と現在の図面 (B) を重ね、削除 (赤)・追加 (緑) された形状を色分けし、寸法値や注記の変更 (例: 40 → 45) を一覧にします。",
    steps: [
      "「図面の版を記録」で基準の版を記録しておきます。",
      "「図面」タブの「図面の比較」をクリックし、基準の版を選んで「比較」をクリックします。",
      "2D ビューアに差分が表示され、比較パネルに形状の変更箇所と、注記・寸法の変更 (追加・削除・変更前後の値) が並びます。",
    ],
    tips: ["寸法・注記は内部の id で対応付けるので、位置を動かしただけでは変更になりません。"],
    related: ["dw-version", "draw2d-compare", "compare-revision"],
    keywords: ["drawing compare", "dimension change", "寸法変更", "差分"],
  },
];
