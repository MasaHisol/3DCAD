// 段階 6 スケッチの強化 (#7 拘束ソルバ) と形状の安定化のヘルプ ページ。content.ts が読み込む。
import type { HelpPage } from "./content";

type Page = Omit<HelpPage, "cat">;
const SK = ["sk-status", "sk-block-create", "sk-underlay", "sk-dimension"];
const rel = (id: string) => SK.filter((x) => x !== id);

export const SKETCH_SOLVER_PAGES: Page[] = [
  {
    id: "sk-spline",
    title: "スプライン",
    purpose: "クリックした点を順に通る滑らかな曲線 (補間スプライン) を作成します。閉じたプロファイルの一部にすると押し出し・回転できます。通過点はドラッグで動かせ、一致・固定・水平などの拘束を付けられます。",
    steps: ["スケッチ編集中に「スプライン」をクリックします。", "通過点を順にクリックします。", "Enter かダブルクリックで確定します。始点をもう一度クリックすると閉じたスプラインになります。"],
    tips: ["曲線は 3 次ベジェ (OCC の B スプライン) として正確に作られます。", "形の滑らかさは「曲率コーム」で確認します。", "DXF 書き出しでは SPLINE として出力されます。"],
    related: ["sk-comb", "sk-line", "extrude"],
    keywords: ["spline", "curve", "スプライン", "自由曲線"],
  },
  {
    id: "sk-comb",
    title: "曲率コーム",
    purpose: "スプラインの曲率をくし形 (コーム) で表示します。くしの長さが曲率に比例し、曲がりの外側に描かれます。パネルで表示の切り替え・倍率の調整を行い、最大曲率と最小半径を確認できます (スプラインを選択すると、選択したものだけを対象にします)。",
    steps: ["スケッチ編集中に「曲率コーム」をクリックします。", "倍率のスライダーでくしの長さを調整します。", "パネルを閉じるとコームも非表示になります。"],
    related: ["sk-spline", "curvature"],
    keywords: ["curvature comb", "曲率", "コーム", "smoothness"],
  },
  {
    id: "sk-status",
    title: "拘束の状態",
    purpose: "スケッチの残りの自由度と、要素ごとの拘束状態を表示します。完全拘束の要素は黒、拘束不足は青、過拘束 (冗長・矛盾する拘束に関係する要素) は赤で描かれます。冗長・矛盾する拘束は、関係する拘束と「どれを削除すれば直るか」の候補付きで一覧になります。",
    steps: ["スケッチ編集中に「状態・ブロック」パネルの「拘束の状態」をクリックします。", "一覧の「… を削除」ボタンで、候補の拘束・寸法を削除します (ボタンにマウスを乗せるとスケッチ上で強調されます)。", "自由度が 0 になれば完全拘束です。"],
    tips: ["スケッチは独立したまとまりごとに分けて解くので、大きなスケッチでも速く計算されます。", "冗長・矛盾があるとステータスバーに件数が表示されます。"],
    related: rel("sk-status"),
    keywords: ["dof", "degrees of freedom", "over constrained", "redundant", "自由度", "過拘束", "冗長"],
  },
  {
    id: "sk-block-create",
    title: "ブロック作成",
    purpose: "選択したスケッチ ジオメトリをブロックにまとめます。ブロックは形が崩れない 1 つのまとまり (剛体) として扱われ、ドラッグすると全体が一緒に移動します。",
    steps: ["ブロックにする線分・円などを選択します (Ctrl / Shift で追加)。", "「ブロック作成」をクリックします。", "ブロックの要素をドラッグすると、ブロック全体が移動します。"],
    tips: ["ブロックの中の点はソルバで固定されるため、外の寸法でブロックの形は変わりません。", "元に戻すには「ブロック分解」を使います。"],
    related: ["sk-block-insert", "sk-block-explode", "sk-status"],
    keywords: ["block", "group", "rigid", "ブロック"],
  },
  {
    id: "sk-block-insert",
    title: "ブロック挿入",
    purpose: "選択したブロックの複製 (内部の幾何拘束を含む) を挿入します。挿入したブロックも剛体として移動できます。",
    steps: ["ブロックの要素を 1 つ選択します。", "「ブロック挿入」をクリックします。複製が右に並んで挿入されます。", "ドラッグして位置を合わせます。"],
    related: ["sk-block-create", "sk-block-explode"],
    keywords: ["block", "insert", "copy"],
  },
  {
    id: "sk-block-explode",
    title: "ブロック分解",
    purpose: "ブロックを解除し、通常のスケッチ ジオメトリに戻します (形はそのまま)。",
    steps: ["ブロックの要素を選択します。", "「ブロック分解」をクリックします。"],
    related: ["sk-block-create", "sk-block-insert"],
    keywords: ["block", "explode"],
  },
  {
    id: "sk-underlay",
    title: "DXF 下絵",
    purpose: "DXF ファイルをスケッチの下絵 (薄い灰色の参照線) として表示します。下絵はスケッチのジオメトリではないのでプロファイルにはならず、なぞって形を描くために使います。下絵の端点にはスナップできます。",
    steps: ["スケッチ編集中に「DXF 下絵」をクリックし、DXF ファイルを選びます。", "線分などのツールで下絵をなぞります (端点に「下絵」スナップが出ます)。", "「下絵の表示」で表示 / 非表示を切り替えます。"],
    tips: ["DWG は DXF に変換してから読み込みます。", "DXF をそのまま編集できるスケッチにするには「インポート」を使います。"],
    related: ["sk-underlay-toggle", "import", "sk-line"],
    keywords: ["dxf", "underlay", "trace", "下絵", "トレース"],
  },
  {
    id: "sk-underlay-toggle",
    title: "下絵の表示",
    purpose: "DXF 下絵の表示 / 非表示を切り替えます。非表示の間は下絵へのスナップも無効です。",
    steps: ["「下絵の表示」をクリックします。"],
    related: ["sk-underlay"],
    keywords: ["dxf", "underlay"],
  },
];

export const STABILITY_PAGES: Page[] = [
  {
    id: "rebuild-diagnose",
    title: "再構築エラーの診断",
    purpose: "再構築でエラーになったフィーチャごとに、どの参照 (面・エッジ) が、なぜ外れたのか (上流のどのフィーチャの編集が原因か) と、修復の候補を表示します。候補の面・エッジを選ぶ、手で選び直す、スケッチを編集する、フィーチャを抑制する、のいずれかで直せます。",
    steps: ["「3D モデル」タブの「再構築エラーの診断」をクリックします。", "エラーの原因を確認し、「候補 1: …」などのボタンで修復します。", "選んだ付け直し先は記憶され、同じ参照がまた外れたときは自動で付け直されます。"],
    tips: ["マークアップのピン・測定の注記・PMI も同じ参照名で面に追従します。", "候補がどれも違うときは「エッジを選び直す」でモデル上をクリックします。"],
    related: ["fillet", "markup-pin", "revisions"],
    keywords: ["rebuild error", "broken reference", "repair", "参照切れ", "修復", "エラー"],
  },
];
