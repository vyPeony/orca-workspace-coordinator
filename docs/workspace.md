# 共通 SQLite と閲覧画面

全製品で一つの `workspace.db` を使用する。既定は本人のホーム直下の `.orca-coordinator`。別の保存先を使う場合は起動前に環境変数 `OWC_HOME` に新規フォルダの絶対パスを指定し、Bot と画面も同じ値で起動する。親は既存、本人だけが使えるローカルの非同期領域とする。配布物・業務 Git の外に置き、リンク、共有ドライブ、同期サービスを避ける。バックアップの作成にはハードリンク対応のファイルシステムを使う。

## 画面

`Dashboard.cmd` で閲覧を開始する。Windows でブラウザが開かなければ端末に出た URL を同じ PC のブラウザで開く。起動ごとの認証情報を含むため URL や画面を共有しない。終了は端末で Ctrl+C。タブを閉じただけではサーバーは止まらない。

製品、進行中・確認待ち・完了、タイトル・対象・結果の検索で絞り込む。件数は選択製品の状態別、下部は検索後の件数。行を開くと条件、次の作業、割当と受入結果が分かる。約 1 秒ごとに変更を確認し、確定後に再取得する。更新停止時は最後の表示が残る。Orca の稼働監視は行わない。

## 製品 Bot の操作

担当する製品名を固定する。人間用の全製品画面は使わず、SQL の直接実行や別製品の探索をしない。製品別の絞り込みは OS 権限による隔離ではない。共有 DB に直接アクセスできる同一ユーザーを信頼できない場合は別の OS アカウントと保存先を使う。

`Setup.cmd` で製品名と照合済みモデル ID を登録する。現行の Bot に旧 Markdown 票への追記をさせない。以下は配布フォルダでの架空例。コマンドラインに秘密、会話全文、生ログを渡さない。PowerShell では各操作の直後に `$LASTEXITCODE` を確認し、非ゼロなら後続を止める。

```powershell
$tool = '.\tools\workspace.mjs'
node $tool list Atlas
node $tool task Atlas '検索結果の確認' 'Client の読み取りのみ' '件数が一致' '条件を確認'
```

- 登録済みの実リポジトリを追加する場合は `node $tool register Atlas $orcaExe $client $server`。本人が出所を確認した Orca 実行ファイルと各 Git ルートの絶対パスを渡す。パスと返却されたセレクターで二度照合し、一括登録する。Workspace ID が未確認ならそれを要する操作を止める。試験用の架空の登録値は使わない。
- `task` は製品名、件名、許可範囲、完了条件、次の作業を受け取る。返された番号と更新版を Bot が利用する。以下の `1` は架空のタスク番号。各更新の次の数字は直前の応答にある `revision`。古い版で失敗したら再読込して内容を確認する。自動で新しい版に置換しない。
- `dispatch` と `receipt` は実際の割当と確認済みの報告の記録専用。起動や送信はしない。要求と実効の不一致は確認待ちになる。報告の出所、モデルの固定、Git の状態、受入条件は別途照合する。固定必須で事前拒否が未実証なら起動・再利用しない。競合や未完了があれば完了扱いにしない。

```powershell
node $tool show Atlas 1
node $tool progress Atlas 1 1 active 'テストを確認'
node $tool dispatch Atlas 1 2 dispatch-a run-a task-a worker-a vendor/model
node $tool receipt Atlas 1 3 dispatch-a message-a '件数一致' '受入可' '比較記録'
node $tool complete Atlas 1 4 '検証完了' '比較記録'
```

## バックアップと復元

UTC 日付ごとの初回更新前と複数 repo の一括登録前に控えを作る。初日の控えには初回登録以降のデータがないため、重要な作業後にも `node $tool backup` を実行する。控えは同一保存先の `Backups` に残る。自動削除はしない。端末故障に備えて別の非公開媒体にも保全する。

1. 書き込みを止める。控えのファイル名を選び、`node $tool restore $backupName $newRoot` で別の新規領域へ復元する。元 DB が破損していても控えを読み取れる。既存先は拒否する。
2. 別端末のセッションで `$env:OWC_HOME = $newRoot` として `node $tool list Atlas` と `node $tool dashboard --open` で確認する。問題があれば元の保存先を維持する。
3. 切替時は全 CLI、Bot と閲覧画面の参照先をそろえる。Git、Orca、成果物は復元されないため再照合する。配布版を戻しても DB は戻らない。

## 登録済み Git での Worker 記録

製品 Bot は次の順で操作する。単体のローカル Git を対象とし、共通ルート、未登録の作業場所、端末再利用、リモートは自動取り込みの対象外。Orca の一覧探索や別製品への照会を行わない。

1. `show` で担当製品のタスク、版、許可範囲と既存の割当を照合する。新規割当の前に `node $tool progress Atlas 1 1 waiting '起動照合中'` で次の作業を残す。競合、既存の照合待ち、結果不明の場合は再起動せず元の Run を照合する。この手順は二重起動を機械的に禁止するものではない。
2. [モデルと推論強度](model-check.md)を照合する。試験専用 Bot と新規 Worker はどちらも `--agent codex --model gpt-6-luna --effort low`。許可済みの起動応答から Dispatch と Run を得る。作業場所は事前に確認した登録パスを使い、名前から推測しない。
3. 対象の結果を確認後、次を実行する。各行の終了コードが非ゼロなら停止する。番号と版は例。

```powershell
node $tool capture Atlas 1 2 $orcaExe $dispatch $run $client
if ($LASTEXITCODE -ne 0) { throw '割当を再照合してください' }
node $tool show Atlas 1
```

`capture` はパスとセレクターで二度確認し、`orchestration worker-show --dispatch <ID> --full --environment local --json` の必要項目だけを保存する。最初の拡張前には追加の控えを作る。要求モデルと製品設定の不一致、対象不明、重複は保存しない。起動記録のモデル・Agent・強度の不一致や欠落は確認待ち。実行時の値は Orca が admitted とした場合だけ別に残す。端末ハンドルを Worker ID として使わない。記録は取得時点のもので自動更新しない。

4. 同じ Run の完了通知について Dispatch、Task、送信元、成果、Git の状態を確認し、上記の `receipt` と `complete` を使う。試験での代替は差異を明記し、通常運用の固定要件を満たした扱いにしない。中断後は `show` で保存済みの割当・報告と版を確認し、未保存の処理だけを行う。
