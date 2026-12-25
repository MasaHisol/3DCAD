# 段階 6 パラメトリック化・寸法の最適化・設計の再利用ライブラリ

## 方程式 (`src/param/equations.ts`, `src/core/expr.ts`)
- パラメータ = 「名前 = 式 [単位]」。式は関数 (sqrt, sin, min, max, if(条件, 真, 偽) …)、比較 (<, >=, == …、真 = 1)、単位 (mm, cm, m, in, ft, deg, rad) を使える。
- 依存グラフ (`paramGraph`)、評価順 (`evaluationOrder`)、循環の検出 (Tarjan の強連結成分, `findCycles`)、影響先 (`dependentsOf`)。
- コマンド「方程式」(`equations`) で一覧をテキスト編集し、値・エラー・循環を表示してから適用する。

## 構成 (`src/param/config.ts`)
- 既存のファミリー表 (`doc.family`) を拡張: 行ごとに `suppress` (抑制するフィーチャ id) と `iprops` (パーツ番号など)。
- `applyConfig` がパラメータ値・抑制・iProperties を書き込む。`configVariant` は構成を適用した複製 (構成ごとの書き出し・部品表用)。
- デザイン テーブルの CSV: 列は 構成名 / パラメータ名 / `抑制:フィーチャ名` (1 = 抑制) / `iProp:キー`。
- コマンド「構成」(`configs`): 有効な構成の切り替え、CSV 入出力、構成ごとの STEP 書き出し (ZIP)。

## 寸法の最適化 (`src/param/optimize.ts`, `service.ts`, `optimizeUi.ts`)
- 計画では NLopt (WASM) を採用としていた。npm の NLopt ビルド (nlopt-js など) はライブラリ全体を 1 つの WASM に含み、LGPL の部分 (Luksan の手法など) を利用者が差し替えられる形になっていない。必要なのは MIT の手法だけなので、NLopt の次の手法と同じ方式を TypeScript で実装した。NLopt のコード・LGPL のコードは同梱していないため、ライセンス画面への追記は不要。
  - `NLOPT_LN_NELDERMEAD` 相当: 変数を [0, 1] に正規化した上下限付き Nelder-Mead。
  - `NLOPT_AUGLAG` 相当: 不等式制約 g(x) ≤ 0 の拡張ラグランジュ法 (PHR)、内側の解法は Nelder-Mead。
- 目的・制約の式で使える量: `mass` (g), `volume` (mm³), `area` (mm²), `bx` / `by` / `bz` (外形寸法 mm) とパラメータ名。
- 1 回の評価 = 別のカーネル エンジン (`rebuildKey("optimize")`) で再構築して質量特性を求める。開いているモデルは変わらない。
- ジョブ管理 (`src/core/jobs`, `compute` プール) で実行し、進み具合の表示と取り消しができる。
- 段階 9 の多目的最適化で WASM 版が必要になったら、MIT の手法だけを含む NLopt を自前でビルドし、この `optimize()` の差し替えとして組み込む。

## U2 設計の再利用ライブラリ (`src/library/user/*`)
- 項目の種類: 標準部品 (part)・設計テンプレート (template)・機構ブロック (block = 小さなアセンブリ)。公開パラメータ・サムネイル・分類・タグを持つ。
- 保存先: ブラウザは IndexedDB (`ulib:<id>`)、デスクトップは `<userData>/library/<id>.json` (`electron/userLibrary.cjs`, preload の `desktop.library`)。
- 配置: アセンブリでは部品 = コンポーネント、ブロック = サブアセンブリ (段階 5 の入れ子)。パーツでは派生ボディ (別エンジンで再構築した STEP を import フィーチャとして挿入)。テンプレートは新しいパーツとして開く。
- ブロックの公開パラメータは、アセンブリのパラメータと中の部品の同名パラメータすべてに効く。
- パック (`.3dclib`, JSON `{ format: "3dcad-library-pack", items }`) で書き出し / 読み込み。

## 制限
- 派生ボディは配置時点の形状の複製 (ライブラリ側を更新しても追従しない)。
- 最適化は微分を使わない手法なので、変数が多い (目安 6 個以上) と評価回数が増える。
