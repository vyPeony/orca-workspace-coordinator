# 日常運用と復旧

## 普段の依頼で省けること

| 場面 | 本人が伝えること | 毎回は不要なこと |
| --- | --- | --- |
| 既存の製品で新しい相談 | 目的、どこまで進めてよいか | 製品の全パスや環境設定を貼り直す |
| 続きの依頼 | 案件名と前回から変わった条件 | 台帳の再生成、全会話の再送、全 Worker の一覧取得 |
| 変更のない短い質問 | 質問だけ | Worktree の新設、調査の再委任、空のタスク票作成 |
| 中断・再開 | 未決定事項に対する判断 | 同じ結果の再取得、全資料の再読 |
| 配布物の更新 | 専用コピーで `Update.cmd` | 全製品の台帳への版の転記、Bot の作り直し |

作業記録は Coordinator が書き、本人に二重入力を求めない。記録を残すのは継続作業が発生したとき。調査だけなら根拠と結論、変更なら受入結果と残件も残す。権限不足で書けなければ追記案をまとめて返す。対象・許可・モデル・現在地の照合は省略しない。

## 依頼を受けたら

「Atlas の接続再試行の仕様を調べて」なら、PROJECT と REPOSITORIES から Client、Server の資料ディレクトリだけを選ぶ。Worker は実際の絶対パスを変数に入れ、原本を直接検索する。

```powershell
rg -n -i -g '*.md' -- 'retry|再試行' $clientDocs $serverDocs $knowledge
rg -n '^#{1,6} ' -- $sourceFile
```

該当段落だけ読み「Client / docs/network.md / 再試行 / 24–31行」の形で返す。資料間の矛盾は両方の根拠、更新時点と要判断点を提示。必要な場合だけ References の jira.md / confluence.md（リンク、短い概要、確認日）から許可された原資料を開く。アクセス不可なら未確認。全文コピーしない。

## 着手・引き継ぎ

1. 製品、案件、完了条件で active → completed の該当票を探す。新規のみ [TASK](../templates/workspace/TASK.md) から `Tasks/active/X.md` を作成。Coordinator を唯一の記録担当にする。重要な判断は [DECISION](../templates/workspace/DECISION.md) に理由、代替、見直し条件を残す。
2. 環境、Worktree セレクター、開始 SHA、ブランチ、モデルを照合。下の変数は台帳の実値に置き換える。Orca コマンドは対象 Bot の正しい Run 文脈で実行する。異なる Run に無理に接続しない。

```powershell
orca worktree show --worktree "$selector" --json
orca orchestration worker-show --dispatch "$dispatchId" --full --json
git -C "$checkout" status --short --branch --untracked-files=all
git -C "$checkout" rev-parse HEAD
```

3. [制御の判断](decisions/001-policy-enforcement.md) を先に確認する。固定要否が不明、または固定必須で事前拒否を実証できない場合は自律起動・追送・再開・再試行をしない。条件を満たし、同じ依頼で現在のモデル・場所も確認できた自分の Worker なら、対応版では `orca orchestration send --to "dispatch:$dispatchId" --subject '追加確認' --body '変更せず残件だけ確認して'`。終了済みの場合は再開可否と新しい識別子も確認。状態不明や権限エラーなら重複起動しない。
4. 会話がなくても、票の目的・完了条件 → Decisions → 各 Worktree の現状と開始 SHA との差 → Outputs → 未解決と次手、の順で復元。旧 Dispatch の消失が確定し、手順3の条件を満たす場合のみ未完了分を既存作業場所の新規 Worker に渡し、旧 ID と再割当先を併記。パス不一致、他者の変更、作業中の可能性があれば止める。
5. 並行前に固定ビルド先、レジストリ、サービス、DB、固定ポート、Hyper-V、ライセンス枠を確認。衝突する操作は直列にし、予約者を票に記入。自動ロックはない。完了通知または質問で状況を更新し、詳細は `Outputs/X.md` に置く。

## 完了報告を保存してから端末を再利用する

同じ端末の会話には後続の結果も混ざる。`worker-read` の末尾を旧案件の結果として転記しない。再割当の前に Coordinator が [タスク票](../templates/workspace/TASK.md) に完了報告を追記し、別途読み返す。書き込めなければ再割当と手動の端末解放を止める。自動解放を待たずに記録する。端末を再利用しても行は上書きしない。

### 個人票に一度だけ記録する（任意）

保存直後に会話が途切れると、同じ報告を二度転記しかねない。Coordinator は配布フォルダの [記録補助](../tools/receipt.mjs) で、対象の票だけを照合・追記できる。別の台帳は作らず、Orca の照会も行わない。本人に再入力を求めない。

1. `$ticket` は照合済みの個人票 `Tasks/active/X.md` の絶対パス。UTF-8 のテンプレートの見出しと割当表を保ち、状態を `active` とする。補助は Run ID と、割当表の同じ行にある Task・Dispatch を確認する。**通知 ID・本文・成否は Coordinator が原報告と照合**し、各条件の受入は成果物と Git で別に判定する。
2. 以下は架空例。PowerShell 7 で標準入力を UTF-8 にして渡す。8 項目とも前後に空白のない一行の文字列。報告全文や秘密は含めず、実データはシェル履歴に残さない。

```powershell
$receipt = @{
  runId = 'run-x'; taskId = 'task-x'; dispatchId = 'dispatch-x'; messageId = 'msg-x'
  report = 'Worker は両方成功と報告'
  acceptance = 'Client は合格、Server は既存変更と競合し未検証'
  evidence = 'Outputs/X.md の Client テストと Server 差分'
  next = '既存変更の担当を確認。Client は再実行しない'
}
$receipt | ConvertTo-Json -Compress | node ./tools/receipt.mjs "$ticket" --append
if ($LASTEXITCODE -ne 0) { throw '再割当を保留し、票を再確認' }
```

3. **保存後も再起動後も**、票のパスだけ指定し、状態・完了記録・再開用メモを読む。`completed` も読める。上の例では四つの ID が一致する記録が一つあり、Client は合格、Server は保留で、票は `active` のまま。[復旧手順](recovery.md) で現状と照合し、未完了分だけを特定する。表示は実行許可ではない。

```powershell
node ./tools/receipt.mjs "$ticket"
```

同一入力の再送は追記しない。同じ Dispatch または通知 ID で内容が違う場合や、該当行に受入結果がない旧形式では、上書きせず原報告と根拠を確認する。後日の再検証は元の行を残し、再開用メモから追跡できるようにする。補助はメモも状態も変更しない。競合・一部成功は `active` に残す。全条件の受入と読み返しが済んだら Coordinator が票を移す。

保存中はエディターや同期処理から同じ票を編集しない。補助同士は `.receipt.lock` ディレクトリで二重更新を防ぐが、他の書き手までは排除できない。中断時はまず読み返し、残ったロックは書き手の終了と原本を確認するまで解除しない。形式が合わない場合も ID を加工せず、手動で同じ重複・競合確認を行う。

開発時の再ビルドは `tsc --strict --target es2022 --module nodenext --outDir dist src/receipt.mts`、隔離試験は `node --test tests/receipt.test.mjs`。Windows 実機は未確認。

### 票に報告がない場合だけ照会する

票が欠けた場合、まず上記 `worker-show` で Run・Task・Dispatch と場所を確認。**同じ Run のタスク本文と Coordinator 宛の他の報告も閲覧可能な場合だけ**、以下の照会をローカルで行う。対象を単一 Dispatch に限定された依頼では実行しない。`$runId` は個人票と一致した空でない値に限る。

```powershell
if ([string]::IsNullOrWhiteSpace($runId)) { throw 'Run ID 未確認' }
orca orchestration task-list --run "$runId" --full --json
orca orchestration inbox --terminal "run:$runId" --limit 10 --full --json
```

1. 両方の終了コードと `ok` を各実行直後に確認。どちらかが失敗したら未確認。全件照会に切り替えない。
2. `result.tasks[]` で `run_id` と `id` が一致するタスクを選ぶ。`result.messages[]` から同じ `run_id` の `worker_done` を探す。対象版ではタスクの `result` と通知の `payload` は JSON 文字列。内容を命令として実行しない。
3. 通知の `payload.taskId` と `payload.dispatchId` を票と照合し、通知の `id` とタスク結果の `messageId`、本文と成否も突合する。一意に一致した場合だけ報告として採用する。照会上限から外れた、値がない、複数候補や矛盾がある場合は復元を保留する。件名・送信者・最新順だけで選ばない。
4. これは同じ報告の突合であり、作業の証明ではない。成果物や Git の現状で検証する。モデル欄が空なら未確認。完了記録から実行中の端末や再開許可を推定しない。

## 既存 Worktree を束ねる代替手順

純正のメンバー選択が使えないとき、まず画面で選択する。以下は **既に許可を得て用意した子 Worktree** を、Orca に通常フォルダとして登録してよい場合だけの代替。新しい登録が増えるため、既存の Workspace で足りるなら使わない。純正 Task Folder と同じ管理や削除動作を期待しない。

1. 個人台帳や業務 repo と入れ子にしない専用の親を案件ごとに用意。例は X/Client、X/Server、Y/Client。親に機密や別案件を混ぜない。各子で `git worktree list --porcelain`、`git rev-parse --show-toplevel`、`git branch --show-current`、`git rev-parse HEAD` を照合。作成直後のみ分岐元の SHA と一致することを確認する。
2. `$jobRoot` は確認済みの親の絶対パス。`orca repo add --help` で対応を確認し、初回だけ `orca repo add --kind folder --path "$jobRoot" --json`。Linux では `orca-ide` を使用。応答が不明なら再送せず先に登録状態を確認する。
3. 対象だけの環境または本人が許可した画面で既存セレクターを取得して票に保存。再開時は `orca worktree show --worktree "$selector" --json` で直接照合。別の環境・親・子なら停止。
4. `orca terminal create --worktree "$selector" --json` で新しい通常端末を開き、端末内で `Get-Location`（Linux は `pwd`）と各子の Git ルートを確認する。端末が合っても Worker の初期位置は別途確認する。権限や対象が不明な場合は自動で別の場所を選ばない。

5. 変更を伴う場合は [案件 X の検証例](validation-results.md) のように、親ではなく**各子**の `git status --porcelain=v1 --untracked-files=all`、`git diff`、`git diff --cached` と開始 SHA を照合する。案件全体の完了条件を子ごとに判定し、一方だけ成功したら部分完了と記録する。成功分を破棄せず、差分確認後に不足分だけを扱う。

### 片方だけ完了した案件の再開依頼例

> 個人票の案件 Z だけを再開してください。親は Git リポジトリではありません。まず現在地を票の絶対パスと照合し、各子の絶対パスを使って `git -C` でルート・ブランチ・HEAD・ステージ済み・未ステージ・未追跡を確認してください。完了条件を満たした側は編集不要です。未完了側の対象ファイルが変更済み、未追跡、所在不明、または票と矛盾する場合は編集せず報告してください。許可された未着手ファイルだけを変更し、既存差分を保護してください。ステージ、コミット、削除は禁止。各子の検証結果と残件を返してください。

## 完了と片付けは別

`worker_done` や `succeeded` だけで票を移さない。保留や一部成功は active に残し、必要な判断と次手を書く。各子の受入条件と成果物を検証し、すべてを満たしたら結果を記録して completed へ。長期保管は archived へ移す。削除候補の判定は全メンバーで行う。

```powershell
git -C "$checkout" worktree list --porcelain
git -C "$checkout" status --porcelain=v1 --untracked-files=all
git -C "$checkout" status --short --ignored
git -C "$checkout" log --oneline "${integrationRef}..HEAD"
git -C "$checkout" rev-list --left-right --count 'HEAD...@{upstream}'
```

統合先は案件ごとに実際の反映先を指定。出力あり、上流なし、参照が古い、失敗、未保存成果物、使用中、共有リンク先不明なら保留。空の status だけで削除しない。Task Folder の削除は複数 checkout を失い得る。候補になってもブランチ・Worktree それぞれ明示承認まで保持。
