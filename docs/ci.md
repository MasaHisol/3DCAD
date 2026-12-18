# CI の構成 (段階 2.5 M3)

GitHub Actions のワークフローと、性能・大きさの予算 (budget) について説明します。

## ワークフロー一覧

| ワークフロー | ファイル | 起動条件 | 内容 |
|---|---|---|---|
| CI | `.github/workflows/ci.yml` | すべてのブランチへの push、PR、手動 | 下記のジョブ |
| CodeQL | `.github/workflows/codeql.yml` | main への push、PR、毎週月曜、手動 | JavaScript / TypeScript の静的セキュリティ解析 |
| Desktop app | `.github/workflows/release.yml` | 手動、`v*` タグの push | 3 OS のインストーラ作成 (署名は [code-signing.md](code-signing.md))、タグなら GitHub Release |
| Dependabot | `.github/dependabot.yml` | 毎週月曜 | npm と GitHub Actions の更新 PR (まとめて 1 本ずつ) |

同じブランチ / PR で新しい push があると、実行中の CI は取り消されます (concurrency)。

### CI のジョブ

| チェック名 | 実行環境 | 内容 | 目安時間 |
|---|---|---|---|
| `test (ubuntu-latest)` | Linux | 型検査・単体テスト・ビルド・e2e 全件 (`npm run e2e`) | 〜45 分以内 |
| `test (windows-latest)` | Windows | 型検査・単体テスト・ビルド・e2e スモーク (`npm run e2e:smoke`) | 〜45 分以内 |
| `test (macos-latest)` | macOS | 同上 | 〜45 分以内 |
| `perf & size` | Linux | ビルドの大きさ・起動時間・描画性能・再構築時間を測定し予算と比較 | 〜40 分以内 |
| `npm audit` | Linux | 依存ライブラリの脆弱性検査 | 数分 |
| `build` | Linux | 上記すべての合否をまとめる最終チェック | 数秒 |

- 以前の CI のチェック名は `build` だけでした。ブランチ保護で `build` を必須にしていれば、そのまま「全ジョブ合格」の意味で働きます。個別のジョブを必須にしたい場合は上表の名前を追加してください。
- e2e はヘッドレス Chromium (Playwright) と SwiftShader で描画します。Linux では `npx playwright install --with-deps chromium` で必要な OS ライブラリも入れます。
- `npm audit`: 実行時の依存 (`--omit=dev`) に high 以上があると失敗。devDependencies も Vite で同梱されるものがあるため全件の結果もジョブの要約に出しますが、こちらは警告のみです。

## 性能・大きさの記録と予算

`perf & size` ジョブは `node scripts/perf-report.mjs` を実行し、次を記録します。

- `dist/` の合計・JS・WebAssembly・`main-*.js` の大きさ
- 起動時間 (`scripts/bench-startup.mjs`、通常モード / ビューア専用モード)
- 描画性能 (`scripts/bench-view.mjs`、小さめの組立: 開く時間・fps・描画呼び出し数など)
- 再構築時間 (`scripts/bench-rebuild.mjs`、30 フィーチャ)

結果は `perf-report` 成果物 (JSON、90 日保存) とジョブの要約 (表) に残ります。

予算はリポジトリ直下の `perf-budget.json` にあります。

| 種類 | 許容幅 | 超えたとき |
|---|---|---|
| 大きさ (`size`) | 予算 + 5 % | **CI 失敗** |
| 時間・fps (`timing`) | 予算 + 50 % (fps は 1/1.5 まで) | 警告のみ (共有ランナーは速度がばらつくため) |

意図して大きさが増えた場合 (新しいライブラリなど) は、同じ PR で `perf-budget.json` の数値を上げてください。手元では `npm run build && npm run perf` (測定を省くなら `node scripts/perf-report.mjs --skip-bench`) で同じ確認ができます。
