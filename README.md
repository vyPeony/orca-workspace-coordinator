# Orca Workspace Coordinator

Windows 11 で、複数製品の開発状況をローカルの SQLite に記録し、ブラウザで確認するためのツールです。製品 Bot は CLI を通じて担当製品のタスクを管理します。

Windows 11・Orca 1.4.325・Codex の実機試験で、単体 Git と複数 Git の Worker による照合・受入、復元した SQLite からの再開を確認しました。[実機報告](docs/validation-results.md)

個人利用向けの公開資料です。外部の Issue・Pull Request は受け付けていません。ライセンスは設定していません。

| やりたいこと | 最初にすること |
| --- | --- |
| 画面だけ試す | 配布 ZIP を展開して `Trial.cmd`。Orca の登録は不要です。 |
| 自分の製品を登録する | [初回の使い方](#初回の使い方)の `Setup.cmd` から始めます。 |
| 作業を再開する | 製品 Bot に「未完了の作業と次にすることを教えて」と送ります。 |
| 進み具合を見る | `Dashboard.cmd` の **概要** で全製品を見渡し、**要確認** で理由と次の作業を確認します。 |
| 登録や表示で困った | [症状別の対処](docs/workspace.md#困ったとき)を確認します。 |

## 配布物を用意する

必要なものは正式版の **Node.js 26.0.0 以上**と **Git 2.50.0 以上**です。追加の npm パッケージや常駐サービスは不要です。本人だけが使うローカルの一時領域を確認し、配布フォルダは業務リポジトリや個人データの外に置きます。

- 配布 ZIP を使う場合は展開し、そのフォルダを開きます。
- `Update.cmd` で更新する場合は、初回から専用の Clone を使います。

  ```powershell
  git clone https://github.com/vyPeony/orca-workspace-coordinator.git
  Set-Location orca-workspace-coordinator
  ```

## 初回の使い方

旧 Markdown 台帳は読み込みません。旧ファイルを残したまま新規に開始します。旧 Bot 規則の台帳更新指示は SQLite に対応していないため、そのまま適用しないでください。

1. **試す場合だけ `Trial.cmd` をダブルクリック**します。一時領域に架空の SQLite DB と Git 3 件を作成し、同時更新、報告、完了、復元を検査してから閲覧画面を開きます。Atlas の完了案件と Beacon の確認待ち案件が表示されます。Orca への登録、通信を伴うモデル照会、Worker 起動は行いません。[Windows と Codex の試験手順](docs/windows-codex.md)
2. **`Setup.cmd` で製品名と要求モデル ID を登録**します。入力形式を間違えた場合はその項目だけ再入力できます。登録後に表示される SOUL 用の4行を次の手順で使います。続けて、Orca で単体照会できる元 Git を1件登録できます。元 Git と `orca.exe` の絶対パスを入力し、照会と SQLite への登録に `yes` で同意すると実行します。空行または入力終了で製品登録だけを完了できます。元 Git の登録に失敗した場合は、原因を確認して `register` だけを再実行します。実効モデルの確認や自律起動の許可は含みません。
3. **必要な元 Git を SQLite に登録し、製品専用 Bot を設定**します。初回に [SQLite 版の SOUL ひな形](templates/sqlite/SOUL.md) を、既存の個人設定を上書きせず専用 Bot の `SOUL.md` に手動で統合します。先頭の個人設定4行を Setup の表示で置き換え、[権限と実行環境](docs/bot.md)を設定します。初期値は照会のみです。以降は「Client の現在のブランチを確認して」のように具体的な依頼だけを送ります。[SQLite の操作・復元手順](docs/workspace.md)と[製品 Bot の運用指示書](docs/bot.md)を参照してください。
4. **`Dashboard.cmd` で全製品のタスクを閲覧**します。**概要** から製品を選んで絞り込み、受入結果と根拠は **完了・成果** で確認します。[各画面の使い方](docs/workspace.md#画面)

| 操作 | Windows | 配布フォルダでの同等のコマンド |
| --- | --- | --- |
| 架空データの試験 | `Trial.cmd` | `node tools/workspace-trial.mjs --open` |
| 製品名と要求モデルを登録し、必要に応じて元 Git を1件登録 | `Setup.cmd` | `node tools/workspace.mjs setup` |
| 全製品を閲覧 | `Dashboard.cmd` | `node tools/workspace.mjs dashboard --open` |
| 配布物を更新 | `Update.cmd` | `node tools/update.mjs` |
| 配布物を巻き戻す | `Rollback.cmd` | `node tools/update.mjs --rollback` |

## 更新

作業中の CLI と閲覧サーバーを終了してから、配布フォルダで `Update.cmd` を実行します。GitHub の `main` を確認するため通信します。変更の確認だけなら `node ./tools/update.mjs --check` を使います。新しい配布版は GitHub で公開した時点の内容で、Windows 検証済みのリリースとは限りません。

- **変更なし、または説明資料・ツールだけが変わった場合**：ここで終了します。既存の台帳は触りません。
- **テンプレートや Bot 規則が変わった場合**：使用中のひな形の差分を手動で確認し、個人設定を残して必要な箇所だけを取り込みます。
- **直前の版に戻したい場合**：`Rollback.cmd` を使います。個人データや後から変更した Bot の設定は巻き戻しません。

[更新・復旧の詳細と停止時の対処](docs/update.md)

## アンインストール

ZIP を展開しただけなら、個人データが入っていないことを確認し、展開先を削除すれば完了です。Bot や Skill に反映した場合は、先に以下を行います。

1. 新しい依頼を止め、進行中の Worker の状態、未完了の作業、成果物の場所を SQLite のタスクに残します。
2. 対象 Bot の `SOUL.md` を導入前の控えと比較し、この運用のために追加した規則だけを外します。変更した権限を元に戻し、その後の個人編集は残します。
3. `orchestration` Skill は、今回新たに導入し、他の Bot や Agent が使っていない場合だけ管理画面で解除します。`orca skills installed` で結果を確認します。導入元や共有状況が不明なら残します。
4. 対象 Bot が配布物を参照していないことを確認します。Clone した場合は、配布フォルダ内で `git status --short -uall` を実行し、未コミットの変更を確認します。未送信のコミットや Git の管理外のファイルも含め、必要なものを退避してから配布フォルダだけを削除します。

**個人用の台帳、成果物、Bot の履歴、業務リポジトリ、Worktree は削除しません。** Orca、Copilot CLI、Git、Node.js もそのまま残します。

## 運用・検証メモ

- [Bot の設定と再開](docs/bot.md) · [タスク・閲覧画面・復元](docs/workspace.md)
- [モデル照会](docs/model-check.md) · [Windows 11 と Codex の統合試験](docs/windows-codex.md)
- [検証結果](docs/validation-results.md) · [設計判断](docs/decisions/002-shared-sqlite.md) · [資料一覧と旧版資料](docs/README.md)

Windows 11 の Orca 1.4.325 では、Task Folder の共通ルートと各 Git のモデル候補照会にも成功しました。[実機の照会結果](docs/validation-results.md)

Ubuntu の隔離環境では専用 Bot から Codex Worker を起動し、SQLite への記録と復元まで確認しました。[検証結果と必要だった承認](docs/validation-results.md)

Linux 版 1.4.324 では Task Folder の共通ルートのモデル候補照会が失敗し、各 Git の照会は成功しました。[対象別の診断](docs/model-check.md)

今回の最終検証対象は Windows 11 と Codex です。Copilot 固有の動作は対象外です。
