# Orca Workspace Coordinator

Windows 11 で、複数製品の開発状況をローカルの SQLite に記録し、ブラウザで確認するためのツールです。製品 Bot は CLI を通じて担当製品のタスクを管理します。Windows 11 では SQLite、閲覧画面、Codex Worker の単体起動を確認しました。Orca 1.4.322 で複数リポジトリの並列配置とメモからの再開にも成功しました。[共通ルートのモデル候補照会は失敗](docs/validation-results.md)しています。

Ubuntu の隔離環境では専用 Bot から Codex Worker を起動し、SQLite への記録と復元まで確認しました。[検証結果と必要だった承認](docs/validation-results.md)を参照してください。Linux 版 1.4.324 でも共通ルートの照会は失敗するため、[対象別の診断](docs/model-check.md)で各 Git の結果と区別します。

個人利用向けの公開資料です。外部の Issue・Pull Request は受け付けていません。ライセンスは設定していません。

## まず架空データで試す

必要なものは正式版の **Node.js 26.0.0 以上**と **Git 2.50.0 以上**です。追加の npm パッケージや常駐サービスは不要です。本人だけが使うローカルの一時領域を確認し、配布物を業務リポジトリや個人データの外に展開します。

**初回は `Trial.cmd` をダブルクリック**します。架空の Git 3 件を作り、別プロセスでの同時更新、報告、完了、復元を検査してから閲覧画面を開きます。Atlas の完了案件と Beacon の確認待ち案件が見えれば画面の確認もできます。Orca への登録、通信を伴うモデル照会、Worker 起動は行いません。[Windows と Codex の試験手順](docs/windows-codex.md)を参照してください。

## 実際の製品を登録する

旧 Markdown 台帳は読み込みません。旧ファイルを残したまま新規に開始します。旧 Bot 規則の台帳更新指示は SQLite に対応していないため、そのまま適用しないでください。

| 操作 | Windows | 配布フォルダでの同等のコマンド |
| --- | --- | --- |
| 架空データの試験 | `Trial.cmd` | `node tools/workspace-trial.mjs --open` |
| 製品名と Worker モデルを登録 | `Setup.cmd` | `node tools/workspace.mjs setup` |
| 全製品を閲覧 | `Dashboard.cmd` | `node tools/workspace.mjs dashboard --open` |
| 配布物を更新 | `Update.cmd` | `node tools/update.mjs` |
| 配布物を巻き戻す | `Rollback.cmd` | `node tools/update.mjs --rollback` |

[SQLite の操作、Bot 向け手順、バックアップと復元](docs/workspace.md) を確認してください。初期設定は製品名と要求モデルの記録までです。実効モデルの確認や自律起動の許可は含みません。

更新を使う場合は ZIP の代わりに専用の Clone を用意します。

```powershell
git clone https://github.com/vyPeony/orca-workspace-coordinator.git
Set-Location orca-workspace-coordinator
```

## 更新

作業中の CLI と閲覧サーバーを終了してから、配布フォルダで `Update.cmd` を実行します。GitHub の `main` を確認するため通信します。変更の確認だけなら `node ./tools/update.mjs --check` を使います。新しい配布版は GitHub で公開した時点の内容で、Windows 検証済みのリリースとは限りません。

- **変更なし、または説明資料・ツールだけが変わった場合**：ここで終了します。既存の台帳は触りません。
- **テンプレートや Bot 規則が変わった場合**：既存製品にも必要な差分だけを確認します。自動上書きはしません。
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

[解説資料の目次](docs/README.md) から目的別に探せます。旧 Markdown 方式の資料は過去の運用を確認するために残しています。

- [日常運用と会話消失時の復旧](docs/operations.md) · [権限とデータの扱い](docs/security.md)
- [設計](docs/architecture.md) · [Orca の版による違い](docs/research.md) · [モデル制御の判断](docs/decisions/001-policy-enforcement.md)
- [Ubuntu・Windows での検証結果](docs/validation-results.md) · [Windows 実機での確認手順](docs/validation.md) · [次の検証項目](docs/next.md)

Windows 11 と認証済み Copilot を組み合わせた実機検証は未完了です。Ubuntu の隔離環境で確認した範囲とは分けて記録しています。
