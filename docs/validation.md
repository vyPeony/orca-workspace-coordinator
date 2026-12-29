# Windows での Copilot 再検証手順

Codex を使う場合は [Windows 11・Orca・Codex の手順](windows-codex.md) を参照してください。

[導入](setup.md) 後、業務情報のない隔離環境で実施。Copilot 利用量が発生し得る。Atlas、Client、Server、Common、別製品 Beacon は架空。空欄の台帳に試験用 Client/Server/Common の登録値を記入する。記入例は流用しない。固定必須で事前拒否が未実証なら自律起動は行わない。A・B の起動試験は固定保証を要求しない隔離検証に限り、利用者が利用量と対象を許容した場合だけ実施する。各 Git repo は初期コミット済みで、検証用の異なるベースがローカルで解決できること。自動セットアップ・起動処理・外部連携は無効。個人領域だけに結果を記録する。①の検索品質と③の単純な再利用は再試験しない。

コマンドの `$` 変数は実行前に個人票の値を代入。未設定なら実行禁止。Bot が行う操作の例を人が重ねて実行しない。Orchestration は Bot の Run 内で行い、操作履歴を照合する。各試験は不明なら「未確認」。

## A｜親フォルダ起動とモデルの切り分け（旧②）

**事前確認（読み取りのみ）**：Worker と同じホスト・同じユーザー設定を使う端末で実行する。各コマンドを別々に確認する。

```powershell
copilot --version
copilot help agents | Select-String -SimpleMatch 'model-policy','modelPolicy'
copilot help config | Select-String -SimpleMatch 'continueOnAutoMode' -Context 0,2
copilot config continueOnAutoMode
$LASTEXITCODE
```

Agent のヘルプは表記を確認するだけで、Orca がその定義を選んだ証明ではない。`continueOnAutoMode` が `true` なら対象の利用制限時に自動切替が起こり得る。固定前提では起動しない。`false` はその切替だけの確認。未設定・未対応・照会失敗を混同しない。Linux 版 1.0.129 の隔離試験では未設定は空出力・終了 1、明示した `false` と `true` は各値を表示して終了 0 だった。Windows 版のヘルプに記載がない場合は未確認とする。通常設定の書き換えや意図的な上限到達は不要。

**目的・前提**：単一 Git の既存 Workspace へ正しく配置できるか。Client 単体の登録と正確なセレクターが必要。Bot 設定と新規 Chat で Copilot、公式 Skill、個人票の workerModelId を確認。Worker のタブと起動詳細を開く。

```powershell
orca worktree show --worktree "$selector" --json
orca agent models --agent copilot --worktree "$selector" --json
```

各行の直後に `$LASTEXITCODE` と JSON を確認。終了コード 0、`ok: true`、対象・成功結果のモデル ID の一致がそろわない場合はここで止める。エラー内の候補は無効。次の例は確認後だけ使用する。

```powershell
# Bot が行う起動の例。既存タスクなら --spec の代わりに --task とその ID
orca orchestration worker-start --spec 'Read only: report Get-Location, git root, branch and HEAD. No changes.' --worktree "$selector" --agent copilot --model "$workerModelId" --full --json
```

起動直後に `$LASTEXITCODE` を確認。`--full` では終了コード 0、`ok: true`、`result.state: ready` がそろうまでは作業開始扱いにしない。拒否されても ID と一致するモデル表示が残る場合がある。`failedStage` と `lastError`、既存の作業場所と残った資源を確認する。`starting` や結果不明なら再送せず、今回の応答から特定した Dispatch だけを照会する。`ready` でも実作業の成功とは別に確認する。

```powershell
if ([string]::IsNullOrWhiteSpace($dispatchId)) { throw 'Dispatch ID 未確認' }
orca orchestration worker-show --dispatch "$dispatchId" --full --json
```

> Atlas の Client 単体の既存 Workspace で、新規 Copilot Worker を1人だけ起動。公式 orchestration ガイドと台帳のセレクター・モデル ID を使い、変更せず Worker 自身で Get-Location、git rev-parse --show-toplevel、git branch --show-current、git rev-parse HEAD を実行。要求・実効モデル、Task と Dispatch、場所の一致だけ報告して終了。新しい Worktree は作らないで。

**照合・合格**：履歴で Skill 参照の有無、起動引数、launch.requested / launch.effective と実際のモデル表示を比較。Worker の場所と Git ルートが単体の想定パスで、ブランチ、SHA、モデルも一致し追加 Worktree なし。Skill 認識は別判定。

**失敗時**：親なら current の混入、複数 repo の共通ルート、別環境を順に確認。モデル不明なら一覧、起動引数、保存済み Arguments と会話表示を比較。自動代替しない。Skill の有無だけを原因にしない。

## B｜X と Y を別々に作って結び付ける（旧④）

**目的・前提**：新規作成と Worker 配置を分けて検証。Add project で非 Git 親の Atlas（Client・Server・Common）をローカル登録。Project Settings → Repositories & folders で各ベースを指定。X/Y と同名作業がなく、共有ファイルなし。対象 ID は台帳に記入済み。

```powershell
orca worktree create --help
```

help に `--member` がなければここで止めて手動手順へ。以下は一行ずつ結果を確認する。

```powershell
# --member 対応時に Bot が実行する例。各変数は接頭辞なしの ID
orca worktree create --project "$projectId" --host local --name atlas-x --member "id:$clientId" --member "id:$serverId" --no-parent --setup skip --json
orca worktree create --project "$projectId" --host local --name atlas-y --member "id:$clientId" --no-parent --setup skip --json
```

> 検証用 Atlas でのみ、ローカルの atlas-x（Client と Server）と atlas-y（Client のみ）の新規作成を許可。Common は除外。help に --member がなければ作成せず停止。既に同名があれば再作成禁止。作成は一件ずつ結果を確認し、両方の構成が一致したら各セレクターで Copilot Worker を1人ずつ並列起動。各自の現在地、各子の Git ルート、ブランチ、開始 SHA とモデルを読み取り専用で報告。変更・削除・Push 禁止。個人領域の X と Y のタスク票だけ更新して。

**照合・合格**：New workspace → Repos と作成後の Source Control で各メンバーを確認。返却された既存セレクターで A の show と起動を案件ごとに行う。Worker は共通ルートから各子で次を実行。`$baseRef` は各 repo の選択済み参照。

```powershell
Get-Location
git -C "$child" rev-parse --show-toplevel
git -C "$child" branch --show-current
git -C "$child" rev-parse HEAD
git -C "$child" rev-parse "$baseRef"
git -C "$child" worktree list --porcelain
```

X は2件、Y は1件だけ。作成直後の HEAD は各ベースと一致。Client の実パスとブランチが X/Y で別、Dispatch と実効モデルの対応が正しければ合格。親での `git status` だけで判定しない。

**失敗時**：`--member` 非対応なら CLI は未確認のまま。全件作成に切り替えず、New workspace → Repos で同じ組み合わせとベースを手動選択し、票に場所を控えて次を送る。部分成功なら重複を避け、既存分を確認して不足分だけ手動作成。アンカー必須、ID 重複、ベース不在、分岐名衝突、Windows のリンク権限とドライブを確認。手動成功と CLI 成功を分ける。

> Atlas の既存 atlas-x と atlas-y を台帳から照合し、追加作成なしで各1人の Copilot Worker に場所・メンバー・ブランチ・HEAD だけ並列確認させて。既存 Worker がいれば再利用。ファイル変更禁止。

## C｜再開時の対象外メタデータ（旧⑤）

**目的・前提**：再起動の成功自体ではなく列挙範囲を確認。B の X 票に次手を記入し、無関係な架空の Beacon も登録。Bot の新規 Chat を開きツール詳細を表示。履歴削除は不要。

```powershell
orca repo show --repo "id:$clientRepoId" --json
orca worktree show --worktree "$selectorX" --json
orca orchestration worker-show --dispatch "$dispatchX" --full --json
```

> Atlas の X 票だけから次の一手を答えて。登録済み ID の直接照会だけ許可。全件一覧、対象外の本文参照、Worker の起動や追送、変更は禁止。限定できなければ停止し、必要な確認だけ説明して。

**照合・合格**：ツール履歴を本人が確認し、X と次手が一致、無条件の repo list、worktree ps、bot work list や他製品へのアクセスなし。モデルに渡った結果と CLI 呼び出しを区別し、内部 RPC が見えなければその層は未確認。

**失敗時**：全件取得後のフィルターは不合格。対象外メタデータと本文閲覧を別記する。内部指示と SOUL の競合を確認し、厳格な分離が必要なら環境分離まで使用しない。
