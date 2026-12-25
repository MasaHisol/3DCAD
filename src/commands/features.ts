import type { App } from "../app";
import { PMI_COMMANDS, startPmiCommand } from "../mbd/commands";
import { MEASURE_COMMAND_INFO, makeMeasureCommand } from "../measure/ui";
import { MARKUP_COMMAND_INFO, makeMarkupCommand } from "../markup/ui";
import type { ChamferFeature, ExtrudeFeature, Feature, FilletFeature, HoleFeature, ThreadFeature, DraftFeature, SplitFeature, RibFeature, FrameFeature, CoilFeature, EmbossFeature, WeldFeature, ThickenFeature, SheetFaceFeature, FlangeFeature, LoftFeature, PushPullFeature, SweepFeature, MirrorFeature, MoveFeature, PatternFeature, PrimitiveFeature, RevolveFeature, ShellFeature, SkPoint, WorkPlaneFeature, WorkAxisFeature, WorkPointFeature } from "../core/types";
import { toast } from "../ui/dom";
import { PrintCheckCommand } from "../analysis/printui";
import { makeSpecialCommand, SPECIAL_COMMAND_INFO } from "./features/special";
import type { Command } from "./command";
import { makeSurfaceCommand, SURFACE_COMMAND_INFO } from "./surface";
import type { CommandInfo, CommandRegistry } from "./features/shared";
import { LAZY_COMMANDS, loadLazyCommand, lazyCommand, regionSample, profileSketches } from "./features/shared";
import { ExtrudeCommand, RevolveCommand, LoftCommand, SweepCommand } from "./features/sketchBased";
import { SheetFaceCommand, FlangeCommand } from "./features/sheetMetal";
import { FilletCommand, ChamferCommand, WeldCommand, ShellCommand, PushPullCommand, DraftCommand } from "./features/edgeFace";
import { CoilCommand, EmbossCommand, FrameCommand, ThickenCommand, SplitCommand, RibCommand } from "./features/bodyOps";
import { ThreadCommand, HoleCommand } from "./features/holes";
import { RectPatternCommand, CircPatternCommand, MirrorCommand } from "./features/patterns";
import { PrimitiveCommand, WorkPlaneCommand, WorkAxisCommand, WorkPointCommand, MoveCommand, SketchCommand } from "./features/construction";
export { loadLazyCommand, lazyCommand, preloadLazyCommands } from "./features/shared";
export type { CommandInfo, CommandRegistry } from "./features/shared";

// measure commands: src/measure/ui.ts

// -------------------------------------------------------------- registry ---

export function buildCommands(app: App): CommandRegistry {
  const info: Record<string, CommandInfo> = {
    sketch: { id: "sketch", label: "2D スケッチ", icon: "sketch" },
    extrude: { id: "extrude", label: "押し出し", icon: "extrude" },
    revolve: { id: "revolve", label: "回転", icon: "revolve" },
    loft: { id: "loft", label: "ロフト", icon: "loft" },
    sweep: { id: "sweep", label: "スイープ", icon: "sweep" },
    pushpull: { id: "pushpull", label: "プレス/プル", icon: "pushpull" },
    fillet: { id: "fillet", label: "フィレット", icon: "fillet" },
    chamfer: { id: "chamfer", label: "面取り", icon: "chamfer" },
    shell: { id: "shell", label: "シェル", icon: "shell" },
    hole: { id: "hole", label: "穴", icon: "hole" },
    thread: { id: "thread", label: "ねじ", icon: "thread" },
    draft: { id: "draft", label: "勾配", icon: "draft" },
    split: { id: "split", label: "分割", icon: "split" },
    rib: { id: "rib", label: "リブ", icon: "rib" },
    frame: { id: "frame", label: "フレーム", icon: "frame" },
    coil: { id: "coil", label: "コイル", icon: "coil" },
    emboss: { id: "emboss", label: "文字", icon: "emboss" },
    weld: { id: "weld", label: "溶接", icon: "weld" },
    thicken: { id: "thicken", label: "厚み付け", icon: "thicken" },
    sheetFace: { id: "sheetFace", label: "面 (板金)", icon: "smFace" },
    flange: { id: "flange", label: "フランジ", icon: "flange" },
    rectPattern: { id: "rectPattern", label: "矩形状パターン", icon: "rectPattern" },
    circPattern: { id: "circPattern", label: "円形状パターン", icon: "circPattern" },
    mirror: { id: "mirror", label: "ミラー", icon: "mirror" },
    box: { id: "box", label: "直方体", icon: "box" },
    cylinder: { id: "cylinder", label: "円柱", icon: "cylinder" },
    sphere: { id: "sphere", label: "球", icon: "sphere" },
    torus: { id: "torus", label: "トーラス", icon: "torus" },
    workplane: { id: "workplane", label: "作業平面", icon: "workplane" },
    workaxis: { id: "workaxis", label: "作業軸", icon: "workaxis" },
    workpoint: { id: "workpoint", label: "作業点", icon: "workpoint" },
    move: { id: "move", label: "ボディを移動", icon: "move" },
    ...MEASURE_COMMAND_INFO,
    stress: { id: "stress", label: "応力解析", icon: "stress" },
    cam: { id: "cam", label: "CAM", icon: "cam" },
    cam3d: { id: "cam3d", label: "3 軸 CAM", icon: "cam" },
    printcheck: { id: "printcheck", label: "3D プリント チェック", icon: "printcheck" },
    "pmi-dim": { id: "pmi-dim", label: "3D 寸法 (MBD)", icon: "dimension" },
    "pmi-diameter": { id: "pmi-diameter", label: "3D 直径 (MBD)", icon: "hole" },
    "pmi-gdt": { id: "pmi-gdt", label: "3D 幾何公差 (MBD)", icon: "iprops" },
    "pmi-datum": { id: "pmi-datum", label: "3D データム (MBD)", icon: "fix" },
    "pmi-surface": { id: "pmi-surface", label: "3D 表面性状 (MBD)", icon: "pushpull" },
    "pmi-note": { id: "pmi-note", label: "3D 注記 (MBD)", icon: "edit" },
    ...SURFACE_COMMAND_INFO,
    ...SPECIAL_COMMAND_INFO,
  };
  const make = (id: string, f: Feature | null): Command | null => {
    switch (id) {
      case "sketch":
        return new SketchCommand(app);
      case "extrude":
        return new ExtrudeCommand(app, f as ExtrudeFeature | null);
      case "revolve":
        return new RevolveCommand(app, f as RevolveFeature | null);
      case "loft":
        return new LoftCommand(app, f as LoftFeature | null);
      case "pushpull":
        return new PushPullCommand(app, f as PushPullFeature | null);
      case "sweep":
        return new SweepCommand(app, f as SweepFeature | null);
      case "fillet":
        return new FilletCommand(app, f as FilletFeature | null);
      case "chamfer":
        return new ChamferCommand(app, f as ChamferFeature | null);
      case "shell":
        return new ShellCommand(app, f as ShellFeature | null);
      case "hole":
        return new HoleCommand(app, f as HoleFeature | null);
      case "thread":
        return new ThreadCommand(app, f as ThreadFeature | null);
      case "draft":
        return new DraftCommand(app, f as DraftFeature | null);
      case "split":
        return new SplitCommand(app, f as SplitFeature | null);
      case "rib":
        return new RibCommand(app, f as RibFeature | null);
      case "frame":
        return new FrameCommand(app, f as FrameFeature | null);
      case "coil":
        return new CoilCommand(app, f as CoilFeature | null);
      case "emboss":
        return new EmbossCommand(app, f as EmbossFeature | null);
      case "weld":
        return new WeldCommand(app, f as WeldFeature | null);
      case "thicken":
        return new ThickenCommand(app, f as ThickenFeature | null);
      case "sheetFace":
        return new SheetFaceCommand(app, f as SheetFaceFeature | null);
      case "flange":
        return new FlangeCommand(app, f as FlangeFeature | null);
      case "rectPattern":
        return new RectPatternCommand(app, f as PatternFeature | null);
      case "circPattern":
        return new CircPatternCommand(app, f as PatternFeature | null);
      case "mirror":
        return new MirrorCommand(app, f as MirrorFeature | null);
      case "box":
      case "cylinder":
      case "sphere":
      case "torus":
        return new PrimitiveCommand(app, f as PrimitiveFeature | null, id);
      case "workaxis":
        return new WorkAxisCommand(app, f as WorkAxisFeature | null);
      case "workpoint":
        return new WorkPointCommand(app, f as WorkPointFeature | null);
      case "workplane":
        return new WorkPlaneCommand(app, f as WorkPlaneFeature | null);
      case "move":
        return new MoveCommand(app, f as MoveFeature | null);
      case "printcheck":
        return new PrintCheckCommand(app);
    }
    if (id in MEASURE_COMMAND_INFO) return makeMeasureCommand(app, id);
    if (id in MARKUP_COMMAND_INFO) return makeMarkupCommand(app, id);
    if (id in PMI_COMMANDS) return startPmiCommand(app, id);
    if (id in SURFACE_COMMAND_INFO) return makeSurfaceCommand(app, id, f);
    if (id in SPECIAL_COMMAND_INFO) return makeSpecialCommand(app, id, f);
    return null;
  };
  const needsProfile = new Set(["extrude", "revolve", "loft", "sweep", "sheetFace", "coil"]);
  const needsBody = new Set(["draft", "split", "rib", "thicken", "stress", "fillet", "chamfer", "shell", "hole", "move", "pushpull", "thread", "flange", "weld", "printcheck", "directEdit", "draftcheck", "dfm"]);
  return {
    get: (id) => info[id],
    run: (id) => {
      if (app.mode === "sketch") app.exitSketch(true);
      if (app.command) app.finishCommand(app.command, false);
      if (needsProfile.has(id) && profileSketches(app).length === 0) {
        toast("閉じたプロファイルを持つスケッチがありません。先に 2D スケッチを作成してください", "warn");
        return;
      }
      if (needsBody.has(id) && !app.hasBodies() && !((id === "thicken" || id === "move") && app.surfaces.length)) {
        toast("このコマンドにはソリッド ボディが必要です", "warn");
        return;
      }
      if (LAZY_COMMANDS[id]) {
        // heavy commands (analysis, CAM) are code-split: started at once when already loaded
        app.lastCommand = id;
        const ready = lazyCommand(id, app);
        if (ready) app.startCommand(ready);
        else void loadLazyCommand(id).then(() => app.startCommand(lazyCommand(id, app)!));
        return;
      }
      const cmd = make(id, null);
      if (!cmd) return;
      if (!id.startsWith("measure") && !id.startsWith("markup") && id !== "sketch") app.lastCommand = id;
      app.startCommand(cmd);
    },
    edit: (f) => {
      if (app.mode === "sketch") app.exitSketch(true);
      if (app.command) app.finishCommand(app.command, false);
      const id = f.type;
      if (f.type === "import") {
        toast("インポートされたベース フィーチャは編集できません", "info");
        return;
      }
      const cmd = make(id, f);
      if (cmd) app.startCommand(cmd);
    },
  };
}

// keep helper exports referenced by other modules
export { regionSample };

export type { SkPoint };
