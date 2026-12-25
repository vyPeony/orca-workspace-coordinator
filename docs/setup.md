# Windows 11 導入・更新・撤回

## 1. 配布物を取得

繰り返し更新する場合は [README の Git 取得手順](../README.md) で専用コピーを一度だけ取得し、同じフォルダを使い続ける。開発用と兼用しない。ZIP は新しいフォルダに展開して使い、配布版を識別できるよう取得元を控える。インストーラーや追加 API キーは不要。

## 2. Orca と Copilot を確認

Orca デスクトップを起動。Settings → Agents で GitHub Copilot CLI を有効にして本人の契約でサインインする。外部連携・自動化は不要。PowerShell で `Get-Command orca,copilot,git,rg` の出所を確認する。同名の別製品なら実行しない。RTK は任意。以下は業務 repo 外で、一行ずつ。未対応ならその先の変更操作をせず、版差を記録する。

### 一括診断

信頼する配布フォルダで `Doctor.cmd` または `node ./tools/doctor.mjs` を実行する。要対応ならその項目だけ（終了 1）、問題がなければ確認結果を1行（終了 0）表示する。[動作条件](runtime-requirements.md)を満たす Node.js がなければ、`Doctor.cmd` は案内を表示し、他の診断を行わない。Git が未検出・未対応・照会不能の場合は、Git の対応方法を表示する。

`node ./tools/doctor.mjs --details` では Node.js の実行版、Git・Orca・Copilot の `--version` と `orca skills installed --json` の判定を確認できる。Windows は PATH の `git.exe`、`orca.exe`、`copilot.exe` または `copilot.cmd`、Linux は同名の別製品を避けるため Orca には `orca-ide` を使う。CLI 未検出ならまず PATH を確認する。照会ごとに3秒、標準出力と標準エラーの合計で256 KiB を上限とし、生ログやパスは表示しない。

正常に取得した一覧に `orchestration` がない場合だけ「未導入」とする。照会失敗・形式不明・未確認なら導入せず、接続と版を確認する。[固定版の仕様](research.md) では一覧に Skill の版が含まれないため「版情報なし」と表示する。Orca の版で代用しない。導入済みでも Bot の認識や Copilot の認証までは保証しない。

開発時の再ビルドは `tsc --strict --target es2022 --module nodenext --outDir dist src/doctor.mts`、テストは `node --test tests/doctor.test.mjs`。Windows 実機での診断は未確認。

### 手動で詳細を確認する場合

```powershell
orca --version
copilot --version
orca bot list --help
orca skills installed --help

orca orchestration worker-start --help
orca worktree create --help
orca agent models --agent copilot --json
```

直後に `$LASTEXITCODE` を確認。作業場所を選んだ後の個別照会には [読み取り専用チェック](model-check.md) も使える。終了コードが 0 で、JSON の `ok` が `true`、対象 Agent と成功結果の ID が一致するときだけ候補にする。`error.data.models` に希望 ID があっても利用可能とは判定しない。形式不明・認証不足なら未確認で止める。

### 初期設定チェック

製品を追加するとき、同じ環境で確認済みの Skill は再確認不要。Bot の状態だけを調べてもよい。標準の一覧は複数製品を含み、Skill の発見と Bot の状態は別の照会になる。目視で全件を追わずに済むよう、以下では成功した一覧をメモリ上で絞る。補助ツールは Orca を起動せず、入力や設定を保存しない。

**実行前**：対象 PC のローカル環境で、配布フォルダから PowerShell 7 の該当するブロックだけを実行する。`--json` 非対応、文字化け、起動失敗なら画面確認に切り替える。生の一覧は共有しない。

**Skill**（未確認の環境だけ）：

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $reply = orca skills installed --json
  if ($LASTEXITCODE -ne 0) { throw 'Skill 照会失敗。未確認' }
  $reply | node ./tools/check-setup.mjs --skill
  "判定: $LASTEXITCODE"
}
```

`orchestration` が一件なら導入作業は不要。検出は公式版の証明でも、Copilot が読んだ証明でもない。初回のみ新規会話での利用履歴を別に確認する。同名が複数なら出所を照合する。見つからない場合も `orca skills get orchestration --full` で手順を読むだけ。`skills list` は同梱一覧。共通領域やリンクは変更しない。

**製品 Bot**：`bot list` はペア済み PC にも問い合わせ得る。対象外の一覧取得が許されない場合は実行せず、Bots 画面で対象だけを確認する。既知の Bot ID を使用する。製品 ID や表示名で代用しない。ID が不明なら、列挙可能な環境に限り `orca bot list --json` と画面で対応を照合し、本人用の控えに ID を残す。

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $botId = Read-Host '製品 Bot の正確な ID'
  if ([string]::IsNullOrWhiteSpace($botId)) { throw 'ID 未確認' }
  $reply = orca bot list --json
  if ($LASTEXITCODE -ne 0) { throw 'Bot 照会失敗。未確認' }
  $reply | node ./tools/check-setup.mjs --bot "$botId"
  "判定: $LASTEXITCODE"
}
```

- `0`：Skill 一件を検出、または指定 ID が一意で現在の PC の Copilot Bot が一時停止していない。Bot の場合は追加案内なし。製品との対応や実行権限までは判定しない。
- `1`：表示された項目だけを確認する。別 PC・重複・該当なしは未作成の証拠ではない。作り直さない。
- `2`・その他の異常：未確認。到達不能な PC を含む Bot 一覧や未対応形式なら、設定を変えずに止める。

仕様の根拠は Orca 固定版の [Bot 一覧](https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/bots/bot.ts#L194-L205) と [Skill 発見結果](https://github.com/stablyai/orca/blob/61f93128e4b23fe8e9a1917c471de907563ab893/src/cli/skills/skill-sharing.ts#L148-L156)。Windows 実機では未確認。開発時の再ビルドは `tsc --strict --target es2022 --module nodenext --outDir dist src/setup-check.mts`、架空例の検査は `node --test tests/setup-check.test.mjs`。

## 3. 個人領域を作る

初回は [対話式の初期化](initialize.md) で2枚を生成できる。生成済みなら以下のコピーは不要。Orca の登録先とモデルの照合、Bot への反映は別に行う。

### 手動でコピーする場合

エクスプローラーで配布・業務ツリー外の任意の非公開ルートに `Projects\Atlas` を新規作成（Atlas は架空名）。同期・共有対象外か確認。`templates\workspace` から PROJECT.md と REPOSITORIES.md（必要な場合だけ ARCHITECTURE.md）を空の製品フォルダへコピー。既存なら上書きせず差分を手動統合する。

- PROJECT のパス、projectId、workerModelId、モデル固定の要否、取得版を記入。固定必須の場合、事前拒否を実証するまで自律起動しない。Orca の Add project で対象のみ登録。複数なら非 Git 親を選ぶか Project Settings → Repositories & folders → Add で追加。repo ごとの Remote / Base branch と共有物を確認する。
- REPOSITORIES に ID、パス、ベース、資料の場所を記入。ID 不明時のみ、他製品のない検証環境で `orca project list --json`、`orca repo list --json`、`orca worktree ps --json` から対応を確認。正確なセレクターも控える。個人領域はメンバーにしない。
- Tasks\active・Tasks\completed・Tasks\archived、Decisions、Knowledge、References、Outputs は必要時のみ作成。TASK.md と DECISION.md は案件名で新規コピーする。実値は配布元に書き戻さない。

## 4. Bot に反映

Orca の Bots で既存の製品専用 Bot を選ぶ。初回で未作成と本人が確認できた場合のみ、別途新規作成する。Agent は Copilot。他社エージェントで代用しない。Who can ask は本人のみ、自動巡回なしを画面で照合する。異なる場合は変更せずに止める。[安全運用](security.md) も参照。以下は規則が未反映のときだけ。

対象 Bot のフォルダを Orca 側で確認し、既存 SOUL.md を外部の非公開バックアップへ退避コピー。`templates\bot\SOUL.md` の内容を比較し、製品名と絶対パスを置換して必要な段落だけ既存ファイルに追記・統合する。Worker 起動引数の山括弧は変数の説明で、固定値にしない。新規 Chat で「この製品名と個人領域の場所だけ答えて。ツールは使わないで」と照合し、[再検証](validation.md) へ。

## 更新と撤回

専用 Clone の `Update.cmd` を使う。更新のたびに初期化や Bot への再反映はしない。ZIP 利用時や旧版への切り戻しは [更新手順](update.md) を参照。

撤回時は新規依頼を止め、後から加えた変更を残して追記だけ戻し、元の権限にして新規 Chat で確認。Skill は導入前との差分だけを対象に管理画面で解除、または新設と確認できたリンクと共有コピーを他エージェントの利用がない場合に限り退避して installed を再確認。不明なら触らない。配布フォルダを外しても台帳・成果物・Worktree は削除しない。
