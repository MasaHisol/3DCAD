// Nested assembly and in-context design commands (組立 tab, stage 5).
import type { CommandDef } from "./types";

const ASM = ["assembly"] as const;
const doc = { editOnly: true, undo: "document" } as const;

export const NESTED_ASM_COMMANDS: CommandDef[] = [
  { id: "asm-sub-create", label: "サブアセンブリ作成", icon: "assembly", tip: "選択したコンポーネントをまとめてサブアセンブリにします (入れ子にできます)。", envs: ASM, ...doc, needsSelection: true, keywords: ["subassembly", "入れ子"], run: (app) => void app.asm.nested.createInteractive() },
  { id: "asm-sub-place", label: "サブアセンブリ配置", icon: "import", tip: "アセンブリ ファイル (.3dca) をサブアセンブリとして配置します (拘束・入れ子の階層を保持)。", envs: ASM, ...doc, keywords: ["subassembly", "3dca"], run: (app) => void app.asm.nested.placeAssemblyFile() },
  {
    id: "asm-sub-edit",
    label: "その場で編集",
    icon: "edit",
    tip: "選択したサブアセンブリをその場で編集します (他は透明、新しい部品はこの階層に入ります)。もう一度押すと終了します。",
    envs: ASM,
    undo: "view",
    editOnly: true,
    active: (app) => !!app.asm.nested.editing,
    run: (app) => app.asm.nested.editInPlace(app.asm.nested.editing ? null : app.asm.nested.selectedLevel()),
  },
  { id: "asm-sub-dissolve", label: "サブアセンブリ解除", icon: "folder", tip: "選択したサブアセンブリを解除し、中身を 1 つ上の階層に移します。", envs: ASM, ...doc, needsSelection: true, run: (app) => app.asm.nested.dissolve() },
  {
    id: "asm-sub-flex",
    label: "柔軟 / 剛性",
    icon: "c-rigid",
    tip: "サブアセンブリを剛性 (1 つの部品として動く) と柔軟 (中の部品が親の拘束で動く) で切り替えます。",
    envs: ASM,
    ...doc,
    needsSelection: true,
    run: (app) => {
      const n = app.asm.nested;
      const p = n.selectedLevel();
      if (p.length) n.setFlexible(p, !app.asm.doc.subassemblies?.find((s) => s.path.join("\u0001") === p.join("\u0001"))?.flexible);
    },
  },
  { id: "asm-sub-open", label: "サブアセンブリを開く", icon: "open", tip: "選択したサブアセンブリを単独のアセンブリとして開きます。", envs: ASM, undo: "none", needsSelection: true, run: (app) => app.asm.nested.open() },
  { id: "asm-sub-save", label: "サブアセンブリを保存", icon: "saveAs", tip: "選択したサブアセンブリを別のアセンブリ ファイル (.3dca) に保存します。", envs: ASM, undo: "none", needsSelection: true, run: (app) => void app.asm.nested.saveAs() },
  {
    id: "asm-incontext",
    label: "アセンブリ上で作成",
    icon: "project",
    tip: "他のコンポーネントの平面を参照して新しいパーツを作成します。参照先が変わると形状が追従します。",
    envs: ASM,
    editOnly: true,
    undo: "command",
    keywords: ["in-context", "参照", "トップダウン"],
    active: (app) => app.asm.command?.id === "incontext",
    run: (app) => app.asm.nested.startInContext(),
  },
];
