# Orca Workspace Coordinator

Windows 11 の Orca Bot と GitHub Copilot で、複数リポジトリの調査・並行開発を取りまとめる日本語テンプレート集です。会話を失っても、個人用の Markdown と Git から再開できることを重視します。

**ここは配布専用です。** 実値を入力する前にテンプレートを配布元・業務リポジトリの両方から離れた個人領域へコピーしてください。既存 SOUL.md の置換、権限変更、Worktree 作成は自動実行しません。

1. [Windows 導入・更新・撤回](docs/setup.md) — Clone または ZIP。まず Skill の dry-run まで。
2. [安全運用](docs/security.md) → [Bot の規則](templates/bot/SOUL.md) と [個人用テンプレート](templates/workspace/) を手動統合。
3. [実機での再検証](docs/validation.md) — 単体の起動場所、複数 repo の分離、再開時の参照範囲。架空環境で実施。
4. [日常運用と復旧](docs/operations.md) — 資料検索、既存 Worker への追送、会話消失時の再開、片付け前の保護。

## 開発を引き継ぐ方へ

[設計](docs/architecture.md) · [初期報告と未解決事項](docs/validation-results.md) · [一次情報と版差](docs/research.md) · [開発規約](AGENTS.md)

初版は設定と手順の配布まで。Windows 実機での再検証は未完了です。特に `--member` は開発版とリリースタグで差があります。手元の help を優先し、未対応なら画面から選択してください。独自アプリ、追加 AI 契約、常駐サービスは不要です。

ライセンスは未決定です。
