# 構成メモ

> Atlas の架空の記入例です。値や照合結果は説明用であり、実運用への転記・起動・再利用には使いません。

[プロジェクト台帳](PROJECT.md) と同じディレクトリに必要時だけ置く。仕様の正本は原資料に置き、このメモには境界と探し方だけを残す。

## 構成と責務

- `atlas-web` は `atlas-api` の公開ステータスを表示する。UI は表示を担当し、ステータスの判定は API に置く。
- Coordinator が対象 repo と完了条件を確定し、必要な調査・実装・検証を Worker に渡す。repo と Workspace の対応は [リポジトリ台帳](REPOSITORIES.md) を参照する。

## 主な原資料

| 知りたいこと | repo ID | repo ルートからの相対パス | 確認事項 |
| --- | --- | --- | --- |
| ステータス応答の契約 | `atlas-api` | `docs/status-contract.md` | 許容値と応答の意味 |
| 表示の仕様 | `atlas-web` | `docs/status-banner.md` | 取得失敗時の表示 |

個人用の補足を保存するなら、用途に応じて `Knowledge/`、`References/`、`Outputs/` を使う。重要な判断は `Decisions/`、未解決事項と再開手順はタスク票に残す。業務資料の本文や生ログは配布元にコピーしない。
