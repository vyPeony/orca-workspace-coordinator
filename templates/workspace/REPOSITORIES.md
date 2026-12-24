# リポジトリ台帳

[プロジェクト台帳](PROJECT.md) と同じディレクトリに置く。以下は架空例。登録済みの Workspace と実際のメンバーを照合し、Workspace ID と repo ID を取り違えない。同じ repo が異なる Workspace のメンバーであれば、対応ごとに行を分ける。

| repo ID | member 名 | repo の絶対パス | Workspace ID | 既定のベースブランチ | 役割 |
| --- | --- | --- | --- | --- | --- |
| `atlas-api` | `api` | `D:\ExampleSource\Atlas\api` | `ws-atlas` | `main` | ステータス API と応答契約 |
| `atlas-web` | `web` | `D:\ExampleSource\Atlas\web` | `ws-atlas` | `develop` | ステータス表示 UI |

- 各行に対応する member ID、実行環境、`address.worktree` を確認して追記。例: `api` → `未確認` / `local` / `未確認`。不足したまま作成・起動しない。
- ベースブランチは repo ごとに確認する。実際に使った分岐元と開始 SHA はタスク票に残す。タスク固有の Worktree をこの表の repo パスに上書きしない。
- 対象に含める repo と Workspace をタスク票に明示する。調査だけなら既存の作業場所を読み取り、Worktree を作らない。台帳は業務 repo や Task Folder に置かない。
