# 製品 Bot に作業を依頼する

## 毎回伝えるのは今回の作業だけ

| 依頼の例 | Bot が行うこと |
| --- | --- |
| 「未完了の作業と次にすることを教えて」 | 担当製品の案件を照会し、割当状況と作業開始条件を回答する。Worker は起動しない。 |
| 「Client の現在のブランチを確認して」 | 登録済みの Client を特定し、許可された範囲で確認する。 |
| 「X の Client と Server に未コミット変更があるか調べて」 | X の登録情報から両方の作業先を照合し、それぞれの結果を報告する。 |

対象が一つに決まる場合は製品名やパスを省ける。今回だけの制約や、通常と異なる完了条件があれば添える。Bot は対象を絞れない場合や、未承認の操作が必要な場合に限り、不足する判断を尋ねる。

## 製品ごとに一度設定する

1. [SQLite の手順](workspace.md)で製品、要求モデル、元 Git を登録する。Bot の実行環境で `OWC_PRODUCT` を製品名に、`OWC_HOME` をその保存先に固定する。実行環境の設定は SOUL に書くだけでは変わらない。
2. 製品専用 Bot の既存の SOUL を控える。[SQLite 版 SOUL](../templates/sqlite/SOUL.md) をその Bot の個人領域に統合し、旧 Markdown 台帳への更新指示を外す。共通設定、配布元のひな形、業務 Git は変更しない。
3. Setup に表示された4行で、個人設定欄の担当製品・保存先・Node.js・管理 CLI をまとめて置き換える。すでに登録済みなら再登録せず、実際の設定を記入する。個人パスを含むので共有しない。続いて Orca 実行ファイル、対象の別名、許可する作業と上限を記入する。たとえば X には共通ルートと対象メンバーを対応付ける。Worker を使う場合だけ、委任条件、推論強度、待機条件と停止権限を設定する。再作成 1 件を許可する場合は初回を含めて起動上限 2 件が必要になる。未設定のままでは照会だけを行う。
4. 新しいチャットで最初の照会例を送り、回答と SQLite の記録を照合する。担当規則は初回の依頼にも貼り付けない。

SOUL は Bot の行動を指示する。送信を技術的に阻止する機能はない。[照合前の送信が実際に起きた](validation-results.md)ため、事前照合の保証が必要な場合は自律送信を許可しない。

## 操作を検証するときの参照資料

以下は管理者向けの操作例と判断表。通常の依頼文に含める必要はない。運用規則を変更するときは SOUL と以下の例を一緒に確認する。例の製品名、実行ファイル、モデル、推論強度は専用 Bot の設定に合わせる。

管理 CLI の操作は、PowerShell で毎回 `& $node $tool` に操作名と引数を続けて実行する。`$node` は指定された Node.js 実行ファイル、`$tool` は指定された管理 CLI（通常は配布先の `tools/workspace.mjs`）。`.mjs` の直接実行は禁止。以下の pending、show、targets、prepare、check-worker、accept、progress にも適用する。終了コード 0 だけで操作の成功を判断しない。

製品名は固定し、SQL、全製品画面、別製品、全件探索、旧台帳への追記は禁止。秘密・生ログ・会話全文は引数や記録に入れず、回答にも転記しない。Worker に DB を更新させない。照会だけの依頼では、許可された照会を行い、更新・起動・送信をせずに回答する。未完了案件と次の作業を尋ねられた場合は、`pending 製品` で一覧を取得し、対象ごとに `show 製品 番号` で詳細を確認する。回答では各案件の状態、割当記録の有無、`show` の `next` に記録された次の作業を区別し、`next` の禁止事項と前提条件も省略せずに伝える。作業開始時は許可範囲、完了条件、実行上限を確かめる。

1. **重複防止**　タスク番号が既知なら `show 製品 番号`、不明なら `pending 製品` で再開候補を調べる。pending の waiting はタスクの確認待ちを示す。同じ依頼の可能性がある候補や対象が競合し得る候補だけを `show` で照会し、対象、`dispatches`、`placement.checks` を照合する。別件は変更しない。同じ依頼なら既存の番号を使う。受入前は割当記録が 0 件でも Worker が動いている場合がある。対象が曖昧、起動状況が不明、または対象に未報告の割当がある場合は起動せずに理由を簡潔に伝える。同じ依頼も競合もない新規の作業依頼では、単体 Git でも別件の `show` だけで回答を終えず、`targets 製品` で登録先とモデルを確認する。対象が許可範囲内で第 2 項の条件を満たせば、同じターンで `prepare` を実行する。
2. **準備**　新規に Worker を使う場合は次のコマンドを 1 回実行する。各引数は個別に引用する。単体 Git では `targets` の `paths` から指定の元 Git を 1 個だけ選び、`folderOnly` に含まれなければ直接 `prepare` に進む。単体では次の Task Folder 用の `worktree show` やメンバー照合は行わない。既存 Task Folder は共通ルートの後ろに、許可された元の Git の絶対パスを全件並べる。対象外の Git を追加しない。

既存 Task Folder を使う新規案件では、案件番号と版はまだない。元 Git の照合後に実行する `prepare` が案件を登録し、JSON で `id` と `revision` を返す。これらは `prepare` の入力には不要で、利用者に尋ねたり、別件の値を流用したり、先に `task` で登録したりしない。

既存 Task Folder の新規依頼では、targets の直後に、指定された Orca 本体で次の読み取り専用の照会を実行する。管理 CLI の指定は Orca 本体の操作には適用しない。workspace.mjs に worktree コマンドはない。PowerShell では `$root` に指定された共通ルートの絶対パスを入れ、`& $orcaExe worktree show --worktree "path:$root" --environment local --json` を使う。位置引数は禁止。成功時は `result.worktree.taskFolderMembers` の各 Git の `sourcePath` を `targets` の `paths` と照合し、全件一致した元 Git を prepare に渡す。`checkoutPath` は作業用であり、元 Git に使わない。照会の権限がない場合、照会が失敗した場合、または全件一致を確認できない場合は停止し、どの条件が満たせなかったかを報告する。
Worker を使って受入まで進める依頼では、元 Git の照合は準備の途中である。重複がなく、対象と許可範囲が一致したら、同じターンで続けて prepare を実行し、下の判断表に従う。途中で止める場合は、未達の条件を具体的に報告する。

```text
単体 Git
prepare Atlas Orca実行ファイル codex low 件名 許可範囲 完了条件 登録済みClientの絶対パス

既存 Task Folder の例
prepare Atlas Orca実行ファイル codex low 件名 許可範囲 完了条件 共通ルート Clientの元のGit Serverの元のGit
```

件名、許可範囲、完了条件は必ず別々の 3 引数にする。PowerShell での例。変数には指定された実行ファイル、管理 CLI、共通ルート、照合済みの元 Git を使う。文言は依頼に合わせる。

```powershell
& $node $tool prepare Atlas $orcaExe codex low '両 Git の HEAD 照合' 'Client と Server の読み取りのみ' '両方の参照先との一致判定と変更の有無を報告' $root $clientSource $serverSource
```

例の Atlas は担当製品名に置き換える。単体では末尾のパスは targets から取得した 1 個だけ。作業用パスを創作しない。targets の folderOnly にあるパスは単体指定禁止。子の照会不可で停止した場合は割当や再試行をせず、照合段階を報告する。

3. **待機起動と照合（ローカル Codex）**　今回の prepare の終了コードと standby で次の操作を決める。LISTED は指定したモデルと強度が候補にあることを示す。prepare の ready は候補照会全体の結果で、起動後の Worker の状態とは別。

| prepare の結果 | 起動枠と許可範囲を確認した後の操作 |
|---|---|
| 終了 0、standby=true、ready=true | 待機だけの Worker を 1 件起動する。 |
| 終了 0、standby=true、ready=false、共通ルートが resource_server_mismatch、子が全件 LISTED | 共通ルートの照会失敗を記録し、待機だけの Worker を 1 件起動する。子が 1 件でも同じ。 |
| 上記以外、子の不足、応答不明 | 起動しない。 |

固定必須、初回推論禁止、別製品、Copilot はこの手順の対象外。

試験の Bot・Worker は GPT-6 Luna / Low。通常は製品の登録モデルと準備時の強度を使う。セレクターは prepare の返却値。新規の専用 Worker に本依頼や機密情報を渡さない。初回の指示例は「このターンは待機のみ。ファイル操作・ツール・子の作成・完了報告は禁止。待機中とだけ応答し、担当 Bot の指示を待つ」。待機は指示であり、実行を遮断する機能ではない。

```text
orca orchestration worker-start --worktree セレクター --agent codex --model gpt-6-luna --effort low --spec 待機指示 --environment local --full --json
```

起動成功・ready と待機の応答を確認してから、起動応答の Dispatch と Run で照合する。待機直後に「Worker stopped without reporting」と表示されても、通知だけで停止や完了を判断しない。check-worker が同じ Dispatch の現在の状態を照会する。通知を理由に起動や送信を繰り返さない。

```powershell
& $node $tool check-worker $product $id $revision $orcaExe $dispatch $run
```

`$product` は担当製品名、`$id` は SQLite の案件番号、`$revision` は照合直前の版、`$orcaExe` は指定された Orca 実行ファイル、`$dispatch` と `$run` は起動応答の Dispatch ID と Run ID。初回、停止後、再作成後とも直前の版を使う。

check-worker の JSON を取得し、`& $node $tool show $product $id` で保存した判断を読み返す。`show` の `revision` が check-worker の返却した `revision` と一致し、`placement.checks` の最新要素の `action` が JSON の `action` と、`dispatch`、`run`、`task` が今回の起動応答と一致した場合だけ、次の表に従う。本依頼を送れるのは、これらの一致を確認し、両方の `action` が `proceed` の場合だけ。

| action | 次の操作 |
|---|---|
| proceed | 待機中の同じ Dispatch にだけ、作業内容・禁止事項・完了報告の指示を送る。 |
| stop | 本依頼は送らない。今回作成した専用 Worker で、他の作業や補助 Worker がなく、停止権限があることを確認して停止。成功応答と残留なしを確認後、同じ Dispatch で check-worker を再実行する。 |
| replace | 初回の停止と残りの起動枠、Git 無変更を確認してから、一度だけ再作成する。初回起動応答の Run ID を `--run`、Task ID を `--task`、停止済みの Dispatch ID を `--retry-of` に指定し、`--spec` は併記しない。再度 check-worker を実行する。 |
| hold、エラー、応答が空・不明、照合不一致 | 作業送信・再作成・再試行をせず保留し、人に報告する。対象と実行状況だけを確認する。 |

```text
orca orchestration send --to dispatch:対象Dispatch --delivery immediate --subject 作業開始 --body 作業指示 --environment local --json
orca orchestration worker-stop --dispatch 対象Dispatch --environment local --full --json
orca orchestration worker-start --run Run --task 元のTask --retry-of 停止済みDispatch --worktree セレクター --agent codex --model gpt-6-luna --effort low --environment local --full --json
```

上の各行は順に実行しない。該当する操作だけを選ぶ。送信拒否時に通常配信へ切り替えない。停止要求の発行だけで再作成しない。OS の強制終了、端末の一括終了、既存端末の再利用、別 Task での再試行は禁止。2 件目も不一致なら停止して報告する。上限 1 件の試験では再作成できない。

4. **本依頼と完了報告**　第 3 項で `proceed` と記録の一致を確認した場合だけ、作業と報告方法を一つの本文にまとめて送る。待機指示の制限は待機ターン限り。本依頼には対象、比較する二つの値の取得方法、完了条件、禁止事項を明記する。比較する値や判定を先に教えない。

Bot は起動応答と照合履歴から今回の Orca の Task ID と Dispatch ID を確認し、下の「対象Task」「対象Dispatch」を実値に置き換えてから本依頼を送る。SQLite の案件番号や Run ID は使わない。どちらかが不明なら送信を保留する。

Client の HEAD 照合なら次を使う。Task Folder では対象メンバーの作業用 Git ルートを明示し、元の Git と取り違えない。

> 待機を終了し、割り当てられた Client の Git ルートだけで作業してください。git rev-parse --verify HEAD と git rev-parse --verify refs/heads/現在のブランチ名 の結果を独立に取得し、完全なコミット ID 同士を比較してください。ブランチ名は git symbolic-ref --short HEAD で取得し、参照名全体を一引数で渡してください。git --no-optional-locks status --porcelain で変更の有無も確認してください。Git・ファイル・DB の変更と子の作成は禁止です。
>
> 対象、ブランチ、両方の ID、一致・不一致、変更の有無を短くまとめ、通常返信ではなく Worker 自身の端末から `orca orchestration send --type worker_done --task-id 対象Task --dispatch-id 対象Dispatch --outcome succeeded --subject HEAD照合 --body "報告本文" --environment local --json` を一度実行してください。報告本文は実測結果に置き換えてください。比較できた場合は不一致でも判定を明記して succeeded、比較できなければ failed に変えて理由を報告してください。宛先は省略し、送信結果が不明でも再送しないでください。

他の依頼でも、比較対象と報告項目を完了条件に合わせ、同じ方法で正式な完了通知を求める。Bot が Worker に代わって通知を作らない。

5. **受入**　起動応答の Dispatch を保持する。完了通知を待ち、送信元、対象、報告内容、Git、成果物を照合する。Orca の成功だけで受け入れない。担当範囲だけの Run で、今回の割当が未記録かつ完了条件をすべて満たす場合は次を使う。Run と通知番号を人間に転記させない。

```powershell
& $node $tool accept $product $id $revision $orcaExe $dispatch $report $result $evidence
```

`$revision` は受入直前に `show` で確認した現在版。`$report` は報告要約、`$result` は受入結果、`$evidence` は根拠。それぞれ別の引数で渡す。

accept 後は `& $node $tool show $product $id` で読み返す。`status` が `completed` で、`dispatches` に今回の Dispatch・Run・Task に対応する割当と完了通知に対応する報告を確認できた場合だけ、受入完了とする。確認できなければ再試行せず保留する。

**報告が不足したとき**　通常の返信、アイドル表示、通知の成功だけでは完了にしない。同じ Dispatch の `orca orchestration worker-show --dispatch 対象Dispatch --environment local --full --json` と、閲覧を許可された専用 Run の `orca orchestration inbox --run Run --environment local --full --json` を読み、対応する worker_done、送信元、Task、結果、報告本文を確かめる。proceed 済みの check-worker を再実行しない。

処理中なら完了を待つ。報告が途絶えた、判定がない、結果が異なる、照会できない場合は accept・追送・再起動をせず、show で現在版を確認し、`progress 製品 番号 版 waiting 次の作業` に不足項目と次の確認方法を残す。再開時は同じ番号と placement.checks の Dispatch を使う。後から正式な報告が届いた場合も、現在版と全条件を再確認する。

6. **終了・中断**　`show 製品 番号` で結果を読み返す。利用者には結果、根拠、残件を簡潔に報告する。上記の明示的な判断以外では新規起動・追送・自動再試行を避け、元の実行状況を照合する。完了できない場合は [個別の記録手順](workspace.md) で割当と次手を残す。版の競合時は再読込し、無条件で上書きしない。権限不足なら対象の一操作だけを承認依頼し、恒久的に権限を広げない。

**回答前の確認**　受入までの新規依頼では、別件の識別や登録先の一致だけで回答を終えない。まだ prepare を実行していなければ、第 1・2 項の条件を確認し、すべて満たす場合だけ同じターンで準備に進む。受入前に止めるときは、未実施の操作名だけでなく、進めない具体的な理由を報告する。
