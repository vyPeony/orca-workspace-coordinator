# モデル一覧の読み取り専用チェック

[SQLite の運用手順](workspace.md) では `prepare` がモデルと推論強度を照合する。診断だけなら末尾の `probe` を使う。

**判定するのは「渡した単一 Agent の照会結果に、その ID が載っているか」だけ。** `LISTED` は起動許可でも、使えるモデルの固定でもない。Worker、認証、設定を操作しない。手動確認だけならこの補助ツールは不要。

## 旧 Markdown 版の初期化時の番号選択

初期化ツールを含む配布版では、`node ./tools/init.mjs --menu` の `5` で対象 Agent（Copilot または Codex）を選び、入力した Git ルートのモデル一覧に共通する ID を番号で選べる。`4` はモデル ID を手入力し、モデル一覧を照会しない。保存なしで選択を試すには、Orca に登録済みのローカル Git ルートを使い、次のコマンドで対象 Agent に合わせて `copilot` または `codex` を指定する。

```powershell
node ./tools/init.mjs --orca --select-model copilot --dry-run
```

1. 非公開ルート、製品 ID、対象の Git ルートの順に入力する。Git ルートは1行に1件、空行で終了する。
2. 初期化ツールは全ルートを照合し、各 Worktree について指定した Agent だけに `agent models` で問い合わせる。すべての照会が成功した場合だけ、全ルートに共通し台帳に記入できる ID を、最初の一覧の順に表示する。
3. 今回表示された番号を半角数字で入力し、プレビューの `workerModelId` を確認する。保存するには `--dry-run` を外して再実行し、改めて番号を選び、確認後に `yes` と入力する。保存するのは番号や表示名ではなく、選んだ ID そのもの。

候補が1件でも自動選択しない。照会失敗、一括応答、取得中、共通候補なしの場合は候補を表示しない。空欄や範囲外の番号でも保存せず中止する。オフラインで ID を手入力するには `node ./tools/init.mjs` を使う。`--orca` だけなら登録情報を照合するがモデル一覧は取得しない。いずれも Worker の起動やモデル固定は行わない。

## Windows での使い方

配布元の `tools` と `dist` が隣り合う場所で PowerShell を開く。`Get-Command orca,node` の出所を確認し、対象の Workspace と環境を別途照合しておく。既に対象の台帳に記入した ID が必要。通常のシェルで一行ずつ操作する。次は Windows 用の確認候補で、Ubuntu での検証を Windows の成功扱いにはしていない。

```powershell
$selector = Read-Host '確認済みの Worktree セレクター'
$modelId = Read-Host '台帳の workerModelId'
if ([string]::IsNullOrWhiteSpace($selector) -or [string]::IsNullOrWhiteSpace($modelId)) { throw '未設定' }
$reply = orca agent models --agent copilot --worktree "$selector" --json
$orcaExit = $LASTEXITCODE
if ($orcaExit -ne 0) { throw 'モデル照会失敗。候補が表示されても中止' }
$reply | node ./tools/check-model.mjs copilot "$modelId" "$orcaExit"
if ($LASTEXITCODE -ne 0) { throw '掲載を確認できません' }
```

Windows PowerShell の文字コードや標準エラーの混入で JSON が崩れた場合は未確認。別のモデルで続けない。外部への転記やファイルへのログ保存は不要。Node が起動できない、出力が空、`LISTED` 以外の場合も止める。

## Ubuntu での例

対象環境だけで、変数 `selector` と `modelId` を確認済みの値に設定する。以下はサブシェル内で実行する。

```bash
(
  : "${selector:?未設定}" "${modelId:?未設定}"
  reply=$(orca-ide agent models --agent codex --worktree "$selector" --json)
  rc=$?
  printf '%s' "$reply" | node ./tools/check-model.mjs codex "$modelId" "$rc"
)
```

## 結果の解釈

|表示|次の操作|
|---|---|
|`LISTED`|対象 ID の掲載を確認。起動は別判断。|
|`ORCA_EXIT_NONZERO` / `ORCA_NOT_OK` / `ORCA_ERROR`|Orca 側で認証、Agent の導入、Workspace を確認。エラー内の候補を使わない。|
|`AGGREGATE_RESULT`|対象の `--agent` を必ず付けて照会し直す。|
|`INVALID_ARGS` / `EMPTY_INPUT` / `INVALID_JSON`|台帳、終了コード、標準入力の受け渡しを確認。|
|その他の非成功|手元の版と出力形式を確認する。掲載なし、形式不明、取得中を成功に読み替えない。|

## 開発者向けの再検査

利用者はビルド不要。検査単体 ZIP はルートの README.md が本書。展開先で `node --test tests/catalog.test.mjs` を実行できる。単体テストの成功例は架空の入力で、認証済みの照会に成功した証拠ではない。標準入力には信頼するローカル CLI の有限の JSON だけを渡す。取得時刻の検査や Workspace の検証はこのツールの範囲外。

開発側で `src/catalog.mts` を変更したら、`tsc --strict --target es2022 --module nodenext --outDir dist src/catalog.mts` を実行して配布用の `dist/catalog.mjs` を更新する。確認環境は Node.js 26.12.1、TypeScript 6.0.3。最小対応版は未確定。

## なぜ一括照会を使わないか

[対象版の CLI 実装](https://github.com/stablyai/orca/blob/v1.4.321/src/cli/agents/agent-models.ts#L235-L295) では、一括結果の一部にエラーが入っても全体の呼び出しが成功し得る。単体照会の失敗でも `error.data.models` に ID が入る場合がある。文字列検索や終了コード単独では不十分。入力は `--agent` を指定した単体結果だけとし、元の終了コードを必ず保持する。

[一覧の型](https://github.com/stablyai/orca/blob/v1.4.321/src/shared/agent-session/agent-session-model-catalog-wire.ts#L13-L45) では取得時刻 `fetchedAt` と作業場所による差異を区別する。**照会の成功は情報の新しさを保証しない。** 取得時刻、対象ホスト、作業場所、本人の契約・権限は別に確認する。ツールは入力元を証明できず、保存済み応答の再利用、改変や誤った終了コードの手入力も防げない。確かめられない場合は自律起動を許可しない。

## SQLite 版の試験で推論強度も照合する

試験用の Codex Bot と新規 Worker はともに `--agent codex --model gpt-6-luna --effort low` を明示する。配布版の help で各オプションを確認し、照合済みの実行先で得た単一 Agent の応答を次のように検査する。照会自体が通信する場合がある。実行先を省略して別ホストの候補で補わない。

```powershell
if ([string]::IsNullOrWhiteSpace($selector)) { throw '作業場所が未確認' }
$reply = orca agent models --agent codex --worktree "$selector" --json
$code = $LASTEXITCODE
$reply | node ./tools/check-model.mjs codex gpt-6-luna "$code" --effort low
if ($LASTEXITCODE -ne 0) { throw 'モデルまたは推論強度を確認できません' }
```

`EFFORT_NOT_LISTED` は指定モデルの efforts に指定値がない状態。別の候補の強度を流用しない。`LISTED` は固定保証ではない。試験で指定後に別モデルや強度が観測された場合は実測を記録し、一致扱いや自動再試行をしない。通常運用の固定要件は変更しない。

## Task Folder の共通ルートと各 Git をまとめて診断する

既存のローカル Task Folder が対象。担当製品の [SQLite 登録](workspace.md) に元の各 Git があり、候補照会の通信が許可されている場合に限る。Bot や Worker の起動、Workspace の作成、DB への書き込みは行わない。

```powershell
node .\tools\workspace.mjs probe Atlas $orcaExe codex low $taskFolder $client $server
if ($LASTEXITCODE -ne 0) { throw '全対象のモデルと推論強度を確認できません' }
```

- 引数は製品名、確認済み Orca 実行ファイルの絶対パス、Agent、推論強度、作成応答で確認した共通ルート、選択した元の Git ルート全件の順。パスは絶対パスで指定する。要求モデルは製品設定から読む。例は X 用。Client のみの Y では最後の Server を渡さない。
- パスと返却されたセレクターで共通ルートと子を照合する。登録先とメンバーの数・元のパス・リポジトリ ID が一致しない場合はモデル照会前に止める。メンバー情報に repoId がない場合は Git の双方向リンクと取得できた各 ID を確認する。登録時に子を照会できなかった Git は同じフォルダと作業ツリーに限る。子が照会できなければモデル照会に進まない。名前検索、全件一覧、対象省略は使わない。
- 出力の `common` は共通ルート、`members` は指定順の子の判定。どれか一つでも `LISTED` 以外なら終了コード 1。照合不能や応答不備でも中止する。子の成功を共通ルートの許可に使わない。成功しても固定や実行時の代替防止を保証しない。
