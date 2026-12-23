// 段階 5 アセンブリの入れ子とアセンブリ上の設計のヘルプ ページ (src/commands/registry/nestedAsm.ts のコマンド)。content.ts が読み込む。
import type { HelpPage } from "./content";

type Page = Omit<HelpPage, "cat">;
const SUB = ["asm-sub-create", "asm-sub-place", "asm-sub-edit", "asm-sub-dissolve", "asm-sub-flex", "asm-sub-open", "asm-sub-save"];
const rel = (id: string) => SUB.filter((x) => x !== id).slice(0, 4).concat("asm-bom");

export const NESTED_ASM_PAGES: Page[] = [
  {
    id: "asm-sub-create",
    title: "サブアセンブリ作成",
    purpose: "選択したコンポーネントをまとめてサブアセンブリ (入れ子のアセンブリ) にします。サブアセンブリの中にさらにサブアセンブリを作れます。",
    steps: ["まとめるコンポーネントを選択します (モデル ブラウザで Ctrl / Shift)。", "「サブアセンブリ作成」をクリックし、名前を入力します。", "モデル ブラウザでは階層ごとにまとまり、目のアイコンで階層ごと表示 / 非表示を切り替えられます。"],
    tips: ["サブアセンブリは既定で剛性 (1 つの部品のように動く) です。中の部品を親の拘束で動かすには「柔軟 / 剛性」で柔軟にします。", "拘束は階層をまたいで付けられます。", "部品表の「構成」表示は階層ごとに字下げされ、「数量」表示は全階層の部品を合計します。"],
    related: rel("asm-sub-create"),
    keywords: ["subassembly", "nested", "入れ子", "階層"],
  },
  {
    id: "asm-sub-place",
    title: "サブアセンブリ配置",
    purpose: "保存済みのアセンブリ ファイル (.3dca) を、拘束と入れ子の階層を保ったままサブアセンブリとして配置します。",
    steps: ["「サブアセンブリ配置」をクリックし、.3dca ファイルを選びます。", "配置されたサブアセンブリを拘束で位置決めします。"],
    tips: ["その場で編集中のときは、編集中のサブアセンブリの中に配置されます。", "同じ内容の部品は既存の部品定義を共有します。"],
    related: rel("asm-sub-place"),
    keywords: ["subassembly", "3dca", "place"],
  },
  {
    id: "asm-sub-edit",
    title: "その場で編集",
    purpose: "サブアセンブリを親のアセンブリの中で編集します。編集中は他のコンポーネントが透明になり、新しく配置した部品は編集中のサブアセンブリに入ります。",
    steps: ["サブアセンブリのコンポーネントを選択し、「その場で編集」をクリックします。", "部品の配置・拘束・移動を行います (編集中の階層は柔軟として扱われます)。", "もう一度「その場で編集」をクリックすると終了します。"],
    related: rel("asm-sub-edit"),
    keywords: ["edit in place", "subassembly"],
  },
  {
    id: "asm-sub-dissolve",
    title: "サブアセンブリ解除",
    purpose: "サブアセンブリを解除し、中のコンポーネントを 1 つ上の階層に移します。",
    steps: ["サブアセンブリのコンポーネントを選択します。", "「サブアセンブリ解除」をクリックします。"],
    related: rel("asm-sub-dissolve"),
    keywords: ["dissolve", "subassembly"],
  },
  {
    id: "asm-sub-flex",
    title: "柔軟 / 剛性",
    purpose: "サブアセンブリの動き方を切り替えます。剛性では 1 つの部品のように動き、柔軟では中の部品が親の拘束で個別に動きます (機構の確認など)。",
    steps: ["サブアセンブリのコンポーネントを選択します。", "「柔軟 / 剛性」をクリックするたびに切り替わります。"],
    related: rel("asm-sub-flex"),
    keywords: ["flexible", "rigid", "subassembly"],
  },
  {
    id: "asm-sub-open",
    title: "サブアセンブリを開く",
    purpose: "選択したサブアセンブリを単独のアセンブリとして開きます (現在のアセンブリは閉じられるので先に保存します)。",
    steps: ["サブアセンブリのコンポーネントを選択します。", "「サブアセンブリを開く」をクリックします。"],
    related: rel("asm-sub-open"),
    keywords: ["open", "subassembly"],
  },
  {
    id: "asm-sub-save",
    title: "サブアセンブリを保存",
    purpose: "選択したサブアセンブリを別のアセンブリ ファイル (.3dca) として保存します。中の階層・拘束も保存されます。",
    steps: ["サブアセンブリのコンポーネントを選択します。", "「サブアセンブリを保存」をクリックし、保存先を選びます。"],
    related: rel("asm-sub-save"),
    keywords: ["save", "subassembly", "3dca"],
  },
  {
    id: "asm-incontext",
    title: "アセンブリ上で作成",
    purpose: "他のコンポーネントの平面の輪郭を投影したスケッチから、新しいパーツをアセンブリ上で作成します (トップダウン設計)。参照先の部品を変更すると、新しいパーツの形状も追従します。",
    steps: ["「アセンブリ上で作成」をクリックします。", "参照する他のコンポーネントの平面をクリックします。", "面の輪郭を押し出した新しいパーツが作成され、参照先に固定されます。厚さはパーツのパラメータ t で変更できます。"],
    tips: ["参照は形状の参照名で追跡されるため、参照先の寸法を変えても同じ面に追従します。", "参照先の面が削除されると、参照が外れたことがモデル ブラウザに表示されます。"],
    related: ["asm-create", "asm-sub-edit", "asm-constrain"],
    keywords: ["in-context", "top-down", "参照", "投影"],
  },
];
