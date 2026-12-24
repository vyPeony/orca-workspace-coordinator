# プロジェクト台帳

配布元の `PROJECT.md`、`REPOSITORIES.md`、`ARCHITECTURE.md` を、配布物と業務ソースの外にある個人領域の `Projects/Atlas/` 直下へ同名でコピーする。配布物、個人領域、業務ソースは互いに入れ子にしない。以下はすべて架空例。コピー先だけで値を書き換え、実データを配布元に戻さない。

| 項目 | 記入例 |
| --- | --- |
| `projectId` | `atlas` |
| 個人領域ルート（絶対パス） | `D:\ExamplePersonal` |
| プロジェクト領域（絶対パス） | `D:\ExamplePersonal\Projects\Atlas` |
| `workerModelId`（Worker 起動時の要求値） | `example-model-id`（架空。コピー先では環境で確認した ID に置き換える） |
| 対象 | `atlas-api`、`atlas-web` のステータス表示。タスクごとに対象 repo と Workspace を明示する |
| 対象外 | 他プロジェクト、認証基盤、共有インフラの変更 |

- repo・Workspace の対応は [リポジトリ台帳](REPOSITORIES.md)、構成と原資料の所在は [構成メモ](ARCHITECTURE.md) を参照する。
- `Tasks/active/`、`Tasks/completed/`、`Tasks/archived/` に状態別のタスク票を置く。必要時に `TASK.md` を通常は `Tasks/active/TASK-001-status-banner.md` のように別名でコピーし、状態に合わせて移す。作業の正本はこのタスク票であり、Task Folder や Bot の会話ではない。
- 必要時に `DECISION.md` を `Decisions/DECISION-001-status-source.md` のように別名でコピーする。`Knowledge/`、`References/`、`Outputs/` は必要なときだけ作る。
- Worker 起動時は `workerModelId` を明示し、実効値を確認してタスク票に記録する。既定値の継承は前提にしない。実効値が不明または要求値と違う場合は未解決事項として残す。
- 公開側には実名、個人パス、業務情報、社内リンク、鍵、実設定、会話、メモリ、履歴、生ログを載せない。秘密値は個人用台帳にも転記しない。
