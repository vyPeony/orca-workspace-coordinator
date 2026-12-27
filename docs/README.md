# 個人運用ガイド

> [SQLite 版の手順](workspace.md) を先に参照してください。以下の Markdown 台帳とタスク票は旧方式です。

初めて使うときは [インストール](../README.md) → [全体構成](architecture.md) → [Atlas の案件をたどる](walkthrough.md) の順に読む。会話を失ったときは、再インストールや新しい Worker の起動より先に [復旧の判断表](recovery.md) を開く。

## 目的から探す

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

## 証拠の読み分け

- **運用ルール**：このガイドで本人と Bot が守る手順。禁止と書いた操作をシステムが必ず遮断するわけではない。
- **仕様・実装**：[調査記録](research.md) の対象版と根拠を確認する。開発版にある引数が手元の配布版にあるとは限らない。
- **実測**：[検証結果](validation-results.md) には試験ごとに環境と限界を記載。Ubuntu での Codex の実行、Copilot 起動前の観測、Windows での実行は別の証拠として扱う。
- **未確認**：[次の判断基準](next.md) と [Windows 確認手順](validation.md) を参照。まず読み取りだけを行い、許可なしに Worker を起動しない。
