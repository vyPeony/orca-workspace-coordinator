# Windows 11・Orca・Codex の検証後の扱い

[実機報告](validation-results.md)で単体、並列配置、メモからの再開まで確認しました。**Worker は通算 3 件中 3 件使用済みです。追加起動、追送、再作成、再登録は行いません。** 完了済みの試験を繰り返す必要はありません。

## 追加検証の再開（Server が X のメンバー専用の場合）

Windows 担当 AI は前回の製品登録済みの試験 DB を再利用する。初期化、製品の再登録、Orca への追加登録、Worker 起動、モデル候補の再照会は行わない。更新版を別領域に展開する。管理用の試験プロセスで OWC_HOME と Atlas のモデルを確認する。OWC_PRODUCT が設定済みの Bot 環境は使わない。前回の記録から Orca 実行ファイル、Client と Server の元 Git、既存 X の共通ルートを絶対パスでそれぞれ指定する。X の子や Atlas の親フォルダを共通ルートに使わない。前回の試験 DB の親フォルダを $trialHome に設定する。Node.js 26 以上と Orca の起動状態を確認し、$orcaExe には出所を確認した配布版 CLI の orca.exe を使う。

```powershell
$tool = '.\tools\workspace.mjs'
if (!$trialHome -or $env:OWC_HOME -cne $trialHome -or (Test-Path Env:OWC_PRODUCT)) { throw '試験用の保存先と管理用プロセスを確認' }
if (!$orcaExe -or !$client -or !$x -or !$server) { throw '未指定のパスあり' }
$before = node $tool targets Atlas
if ($LASTEXITCODE -ne 0) { throw '試験 DB を確認' }
$config = $before | ConvertFrom-Json
if ($config.model -ne 'gpt-6-luna' -or $config.paths.Count -ne 0) { throw '登録済みの状態を再照合' }
node $tool register Atlas $orcaExe $client --members $x $server
if ($LASTEXITCODE -ne 0) {
    node $tool targets Atlas
    throw '登録中止。部分登録の有無を記録し再試行しない'
}
node $tool targets Atlas
if ($LASTEXITCODE -ne 0) { throw '登録結果を確認' }
```

中断後に登録済みの場合は登録を繰り返さず、照合と復元確認だけを行う。前回と同じ照会条件なら paths は元の 2 パスだけ、folderOnly は Server のみ。dashboard では Server だけに「フォルダ限定・子の照会不可」が出ること、backup と別領域への restore 後も同一であることを確認する。登録時の子パス照会で selector_not_found が出ても、メンバー専用 Git は双方向リンクの確認後に登録できる。登録失敗時は表示された照合段階と引数順の番号を記録し、名前検索や登録のやり直しはしない。結果は匿名で報告する。ここでいったん終了し、以下の追加検証手順の 3 以降は別途許可された範囲に限る。

## 必要時の読み取り専用確認

前回の非公開記録から X と Y の作成応答を確認します。名前指定で `selector_ambiguous` が返った場合、対象なしと判断せず、返された ID またはパスを実機の help に沿って指定します。セレクターは手作りせず、環境と対で扱います。対象が特定できない場合は全件探索や先頭候補の採用をせずに止めます。

```powershell
if ([string]::IsNullOrWhiteSpace($selector)) { throw 'セレクター未確認' }
orca worktree show --worktree "$selector" --json
if ($LASTEXITCODE -ne 0) { throw '作業場所の照会失敗' }
```

位置引数は使いません。応答の成功、対象、環境、パス、セレクターを照合します。照会失敗時は割当済みかどうかを確認し、重複起動しません。

## 共通ルートのモデル候補照会

[Linux では 1.4.324 でも再現](validation-results.md)しました。SQLite に対象が登録済みなら [一括診断](model-check.md) を使えます。診断のために既存の Windows 試験領域を再登録しません。

1.4.322 では並列起動に成功しても共通ルートの照会で `resource_server_mismatch` が発生しました。既存の照会結果を先に確認します。追加照会は通信が許可され、原因の切り分けが必要な場合だけ行います。

- 同じ Agent・実行環境で、共通ルートと各子の識別情報が正しいか確認します。実機の help が対応し、対象限定で照会できる場合だけ、終了コード、応答の成否、エラー種別を作業場所ごとに比較します。
- 子の照会成功や過去の起動成功で共通ルートを合格にしません。エラー内の候補を採用せず、照会成功が必要な運用では起動を保留します。内部 RPC とモデル固定は別に判定します。
- 共有するのは版、対象の種類、匿名化した結果だけです。個人パス、ID、実設定、生ログは手元に残します。

## 初回のみの補足

初回は本人専用の非同期ローカル一時領域を確認し、配布フォルダで `cmd /d /c .\Trial.cmd` を別端末から実行します。Node.js 26 以上と Git 2.50 以上の正式版を確認し、必要なら導入済みの Node.js 26 を試験プロセスの PATH だけで優先します。表示された新しい Atlas を登録し、Git 3 件と DB 試験、画面検索、詳細、自動更新を確認します。再開時はこの補足を実行しません。

## 次回の Windows 担当 AI への依頼（SQLite 版の追加検証）

前回の試験は終了済み。以下は別枠で、まず Worker を起動せず実施する。既存の試験用 Git、Orca 登録、既存 DB は変更しない。通常製品を探索しない。配布元の更新版を別の場所に展開し、Node.js 26 以上、Orca 本体と CLI の版、試験 Git と作成済み X・Y のパスを前回の非公開記録と照合する。コマンドの終了コードと JSON の両方を見る。

1. 試験プロセスの OWC_HOME に新規の専用保存先を指定する。配布先の tools/workspace.mjs で `init`、`product Atlas gpt-6-luna`、`register Atlas $orcaExe $client --members $x $server` の順に実行する。最後の登録先は新しい SQLite のみ。Orca の既存登録を使う。照合できない場合は停止する。
2. 別端末で同じ保存先の dashboard を開く。Bot 相当の実行プロセスだけに `$env:OWC_PRODUCT = 'Atlas'` を設定する。targets Atlas の結果を確認し、pending Client が拒否されることを確かめる。
3. モデル候補照会が許可されていれば、[指示書](bot.md) の prepare を X（Client、Server）と Y（Client のみ）に各 1 回実行する。各回で show と画面の構成・ブランチ・SHA・Common 除外を Git と照合する。候補照会失敗時は終了 1、ready が false、確認待ちであることを確認し、その案件はそこで止める。成功しても X・Y には割り当てない。
4. **別途、専用 Bot と新規 Worker 1 件の許可がある場合のみ**、専用 Run で両方に Codex、GPT-6 Luna / Low を指定する。Bot に指示書と初回設定を渡し、指示書の自然言語の例を 1 回依頼する。担当製品、単体 Git、読み取り専用、上限 1 件を明示する。追加起動や恒久的な権限変更は禁止。代替モデルは記録し、差異があれば自動受入しない。
5. 完了なら show の版 4、割当・報告各 1 件、Git 無変更、画面の自動更新を確認する。中断なら再起動せず状態と次手を記録する。管理用端末で backup と別の新規領域への restore を行い、保存内容を比較する。閲覧を終了し、未完了の有無、必要だった補足と承認数、版と判定だけを匿名で報告する。配布ソース変更、公開、Push は行わない。
