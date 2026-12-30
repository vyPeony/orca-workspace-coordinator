# SQLite 版ガイド

1. [導入と更新](../README.md) から始める。
2. [SQLite の登録・閲覧・復旧](workspace.md) と [製品 Bot の運用指示書](bot.md) を使う。初回に [SQLite 版の SOUL ひな形](../templates/sqlite/SOUL.md) を、既存の個人設定を上書きせず専用 Bot の `SOUL.md` に手動で統合する。以降は「Client の現在のブランチを確認して」のように具体的な依頼だけを送る。ひな形の更新時は差分を手動で確認する。
3. [モデルの診断](model-check.md)、[Windows と Codex の統合試験](windows-codex.md)、[実測と制約](validation-results.md) を確認する。

[共通 DB の設計判断](decisions/002-shared-sqlite.md) · [Orca の調査](research.md) · [更新と巻き戻し](update.md)

## 旧 Markdown 版の資料

以下は過去の方式の参照用。現行の製品登録や Bot 設定には使用しない。`templates/bot/SOUL.md` と `check-bot-rules` は旧 Markdown 専用。

| 知りたいこと | 解説 | 実際に使うもの |
| --- | --- | --- |
| Bot と Worker の分担、どこに情報が残るか | [アーキテクチャ](architecture.md)・[オフライン構成図](architecture-map.html) | [Bot 規則](../templates/bot/SOUL.md) |
| Node.js と Git の対応条件を知りたい | [配布ツールの動作条件](runtime-requirements.md) | `Doctor.cmd` |
| 台帳を自動で作りたい | [初期化](initialize.md) | `node ./tools/init.mjs` |
| 何をどこに記録するか、ID の違い | [台帳と識別子](records.md) | [空の台帳](../templates/workspace/) |
| API と画面をまたぐ案件を再開したい | [Atlas の読み方](walkthrough.md) | [架空の記入例](../examples/Atlas/) |
| Worker を増やすか、既存の会話を使うか | [実行の流れと利用量](dispatch.md) | [着手・追送と結果回収](operations.md) |
| 同じ repo を複数の案件で使う | [作業場所と並行開発](workspaces.md) | [リポジトリ台帳](../templates/workspace/REPOSITORIES.md) |
| 資料を探す、説明が食い違う | [資料検索と判断の残し方](knowledge.md) | [判断票](../templates/workspace/DECISION.md) |
| 報告がない、変更が途中、会話が消えた | [復旧の判断表](recovery.md) | [タスク票](../templates/workspace/TASK.md) |
| モデルを指定しても起動できない | [モデル制御の設計判断](decisions/001-policy-enforcement.md) | [単一 Agent の掲載確認](model-check.md) |
| 設定を変える、元に戻す | [権限と保存先](security.md) | [導入・撤回](setup.md)・[更新と復旧](update.md) |

構成図は取得後にブラウザで開く。Markdown の本文だけでも同じ構成を追える。個人用の記録はこの `docs/` には置かない。
