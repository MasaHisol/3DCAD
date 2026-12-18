# コード署名の手順 (Windows・macOS)

インストーラに署名すると、Windows の「発行元不明」や macOS の「開発元を確認できない」の警告が出なくなります。
署名の仕組みは `.github/workflows/release.yml` (Desktop app) に組み込み済みです。**証明書の購入と GitHub への登録は利用者側の作業**です。

- 登録しなければ、今までどおり署名なしでインストーラが作られます (失敗はしません)。
- Windows と macOS は別々に登録できます。片方だけでも構いません。
- 実行結果の要約に「code signing — unsigned / signed / signed + notarized」と表示されます。

---

## 1. Windows

次の A・B のどちらかを選びます。両方登録した場合は A が使われます。

### A. 証明書ファイル (OV / EV コード署名証明書)

1. **購入**: 認証局 (DigiCert、Sectigo、GlobalSign など) から「コード署名証明書」を購入します。
   - OV (組織認証): 比較的安価。SmartScreen の評判は配布実績とともに徐々に付きます。
   - EV (拡張認証): 高価。2023 年以降、OV・EV とも秘密鍵はハードウェア (USB トークン / クラウド HSM) で保管する決まりのため、**.pfx として取り出せない証明書が大半**です。CI で使うには、認証局のクラウド署名サービスか、下記 B を検討してください。
   - .pfx を発行できる形態 (一部の認証局のクラウド HSM 連携など) を選んだ場合のみ、この方法が使えます。
2. **書き出し**: 証明書と秘密鍵を含む `.pfx` (PKCS#12) をパスワード付きで書き出します。
3. **Base64 に変換**:
   - PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx")) | Set-Content cert.txt`
   - macOS / Linux: `base64 -i cert.pfx -o cert.txt` (Linux は `base64 -w0 cert.pfx > cert.txt`)
4. **GitHub に登録** (リポジトリの Settings > Secrets and variables > Actions > Secrets):

| Secret 名 | 内容 |
|---|---|
| `WIN_CSC_LINK` | 手順 3 の Base64 文字列 |
| `WIN_CSC_KEY_PASSWORD` | .pfx のパスワード |

### B. Azure Trusted Signing (Azure Artifact Signing)

Microsoft のクラウド署名サービスです (月額制、証明書の購入・保管が不要)。利用できる地域・組織の条件は Microsoft の最新情報を確認してください。

1. Azure ポータルで **Trusted Signing アカウント**を作成し、本人確認 (Identity validation) を完了します。
2. **証明書プロファイル** (Public Trust) を作成します。
3. Microsoft Entra ID で**アプリの登録**を作り、クライアント シークレットを発行します。そのアプリに Trusted Signing アカウントの「Trusted Signing Certificate Profile Signer」ロールを割り当てます。
4. **GitHub に登録**:

| 種類 | 名前 | 内容 |
|---|---|---|
| Secret | `AZURE_TENANT_ID` | テナント ID |
| Secret | `AZURE_CLIENT_ID` | アプリ (クライアント) ID |
| Secret | `AZURE_CLIENT_SECRET` | クライアント シークレット |
| Variable | `AZURE_SIGN_ENDPOINT` | 例 `https://eus.codesigning.azure.net/` (アカウントの地域のもの) |
| Variable | `AZURE_SIGN_ACCOUNT` | Trusted Signing アカウント名 |
| Variable | `AZURE_SIGN_PROFILE` | 証明書プロファイル名 |
| Variable | `AZURE_SIGN_PUBLISHER` | 証明書のサブジェクト名 (CN、通常は組織名・氏名) |

Variable は同じ画面の「Variables」タブで登録します (秘密ではない設定値)。

### SmartScreen について

- 署名しても、**配布直後はしばらく SmartScreen の警告 (「Windows によって PC が保護されました」) が出ることがあります**。評判はダウンロード数と時間で蓄積されます。
- 以前は EV 証明書なら最初から評判が付きましたが、現在は EV でも即時ではありません。
- 証明書を更新すると評判がやり直しになる場合があります。同じ発行元名で継続するのが有利です。
- Microsoft に誤検出として提出 (Microsoft Security Intelligence の「Submit a file」) すると早まることがあります。

---

## 2. macOS

1. **Apple Developer Program に登録** (年額。個人または組織)。組織の場合は D-U-N-S 番号が必要です。
2. **Developer ID Application 証明書を作成**: Xcode > Settings > Accounts > Manage Certificates で「+」>「Developer ID Application」、または developer.apple.com の Certificates から作成 (CSR はキーチェーンアクセスで作成)。
3. **.p12 に書き出し**: キーチェーンアクセスの「自分の証明書」で「Developer ID Application: 名前 (チームID)」を右クリック >「書き出す」> .p12 形式、パスワードを設定。証明書と秘密鍵の両方が含まれていることを確認します。
4. **Base64 に変換**: `base64 -i cert.p12 -o cert.txt`
5. **App 用パスワードを作成** (公証に使用): appleid.apple.com > サインインとセキュリティ > App 用パスワード。
6. **チーム ID を確認**: developer.apple.com > Membership details の Team ID (10 文字)。
7. **GitHub に登録** (Secrets):

| Secret 名 | 内容 |
|---|---|
| `MAC_CSC_LINK` | 手順 4 の Base64 文字列 |
| `MAC_CSC_KEY_PASSWORD` | .p12 のパスワード |
| `APPLE_ID` | Apple Developer のアカウントのメールアドレス |
| `APPLE_APP_SPECIFIC_PASSWORD` | 手順 5 の App 用パスワード |
| `APPLE_TEAM_ID` | 手順 6 のチーム ID |

- `MAC_CSC_LINK` だけ登録した場合は署名のみ (公証なし) になります。公証がないと macOS 10.15 以降では警告が出るため、5 つとも登録してください。
- アプリは Hardened Runtime で署名し、`build/entitlements.mac.plist` (JIT と WebAssembly 用の許可) を付けます。設定は `package.json` の `build.mac` にあります。

---

## 3. 署名されたか確認する

1. GitHub の Actions >「Desktop app」>「Run workflow」で実行 (またはタグ `v*` を push)。
2. 実行結果の要約で各 OS が `signed` / `signed + notarized` になっていることを確認。
3. 成果物をダウンロードして確認:
   - **Windows**: .exe を右クリック > プロパティ >「デジタル署名」タブに発行元が表示される。コマンドでは `Get-AuthenticodeSignature .\3DCAD-Studio-Setup-*.exe` (Status が Valid)、または `signtool verify /pa /v <exe>`。
   - **macOS**: .dmg を開き、アプリを「アプリケーション」に入れてから
     - `codesign --verify --deep --strict --verbose=2 "/Applications/3DCAD Studio.app"`
     - `spctl -a -vvv -t exec "/Applications/3DCAD Studio.app"` → `accepted` と `source=Notarized Developer ID` が出れば OK
     - `xcrun stapler validate "/Applications/3DCAD Studio.app"` (公証チケットの添付確認)
   - macOS ではワークフローの「Verify signature」ステップでも同じ確認をしています (失敗しても止まりません)。

## 4. 注意

- 証明書・パスワードはチャットやリポジトリに書かず、必ず GitHub の Secrets に登録してください。
- 証明書には有効期限があります。更新したら Secrets を差し替えてください (期限切れ前に署名したものはタイムスタンプにより有効なままです)。
- フォークからの PR ではリリース用ワークフローは動かず、Secrets も渡りません。
