# 初期検証の整理と未解決事項

以下は導入前の利用者報告の要約。版・原因は未確定。実ログや識別情報は掲載しない。orca-cli は導入済み、orchestration は未導入だった。後者の有無による因果は未検証。

|場面|観測|次の判断|
|---|---|---|
|① 個人資料と複数 repo の横断|問題報告なし|検索漏れ時のみ再試験|
|② 並列実行|親フォルダで起動。手動修正後は完遂|作業場所とモデルを照合する|
|③ 追加依頼|既存 Worker の再利用に問題報告なし|再利用単体は再試験不要|
|④ 複数 repo と単独案件|自動作成失敗。手動登録後は分離できた|作成、メンバー、関連付けを分けて判定|
|⑤ 再起動|継続成功。ただし対象外の一覧メタデータを参照|本文取得の証拠なし。限定取得と事後抽出を区別|

Bot チャット、Bot 設定、Copilot CLI の既定モデル変更だけでは新規 Worker に希望モデルが反映されず、別モデルになった。起動時の明示指定で成功し SOUL に規則を追加したとの報告。固定 ID や継承を前提にしない。

Ask for approval と Approve for me の双方で停止が多く、RTK 経由の一覧操作でも発生。フック原因説は未確定。再発時のみ調査する。

[Windows 再検証](validation.md) は未実施。個人領域に日付、各版、Skill の状態、期待値、観測、判定（合格／失敗／未確認）、次手を残す。公開側には架空環境で再現できる一般的な結論だけ反映する。

## Ubuntu 隔離予備試験（2026-12-24）

公式 Linux x64 サーバー版 1.4.321、外部通信なし、専用ホーム、架空 Git、AI 未使用。通常ユーザーの設定や認証は共有しない。

- `orca-ide skills get orchestration --full` と `skills get orca-cli` が成功。隔離先限定で dry-run → 導入 → ランタイム起動後の `skills installed` に orchestration が出現。ランタイム不在での一覧失敗は未導入を意味しない。
- `repo add` で登録した Git を再起動後に照会できた。`worktree create --repo Client --name atlas-y --no-parent --setup skip --json` と Git 側の一覧で、元のブランチと別の作業場所・ブランチ、同じ開始コミットを確認。
- `worktree create --project Atlas --member Client --name atlas-x --setup skip --json` は引数検査で `--member` を拒否。メンバー選択を外して再実行しない。Multi-Repo 自体の可否はこの結果だけでは判定しない。
- Desktop、Bot からの Skill 認識、実際の AI Worker 起動、モデル強制、Copilot、Windows は未確認。

### 追加実証：既存 Git Worktree を束ねる

別の隔離ホームで、非 Git 親 Atlas の下に Client、Server、Common、別製品に Other を用意した。`--member` 拒否後、各 Git の Worktree が増えていないことを確認した。代わりに Git で案件 X に Client と Server、案件 Y に Client だけを作った。Client は main、Server は別コミットの develop を使用。各子のルート・ブランチ・開始 SHA は期待値と一致し、Common は含まれなかった。

案件の親は通常の `repo add` では拒否された。`--kind folder` を指定すると両方を登録できた。ランタイムを再起動後、保存したセレクターの `worktree show` は各親を返し、応答中に別製品名はなかった。内部での全件取得を否定する証拠ではない。`terminal create --worktree` で日本語と空白を含む両方の親から開始し、子の Git ブランチが X と Y で異なることを端末内で確認した。全 Git 作業場所で未追跡・未コミット変更なし。

これは [既存 Worktree を束ねる代替手順](operations.md) の検証であり、Orca 純正の Multi-Repo 作成、子の Source Control 統合、AI Worker の配置を証明しない。

### 配布物の部分検査

`node --test tests/distribution.test.mjs` は Ubuntu の開発ツリーと、台帳テンプレート・架空例・テストだけを ZIP 展開した日本語と空白入りの別パスで成功。隔離コピーに①例示モデルの混入、②削除可への変化、③リンク切れをそれぞれ入れると検査は失敗した。旧版から作った個人台帳のバイト列は変化しなかった。Bot 規則の移行、Windows での展開、正式リリース全体は未試験。

### 推論強度の確認範囲

Linux 版の `orca-ide orchestration worker-start --help` は `--effort` を表示し、`--model` の併用を要求する。照会が成功した対象モデルの `efforts` に指定値があるかを確認してから使う。未認証の候補や既定値からは決めない。`--terminal` での既存端末利用と同時指定しない。要求値、実効表示、実際の推論は別々に判定する。認証付き試験は未実施。

### 追加実証：モデルが表示されても止めるべき場合

- 外部通信と既存の認証を遮断し、Codex CLI 0.180.0 の実行ファイルだけを読み取り専用で公開。`agent installed` では Codex が検出されたが、作業場所を指定したモデル照会は終了コード 1、`ok: false`、`model_catalog_unavailable`。未ログインでもエラー内のモデル候補は空ではなかった。**文字列の検索だけで起動を許可してはいけない。**
- 同一 Workspace で `--agent` を省いた一括照会は、Codex の項目に未ログインのエラーと空のモデル配列があっても終了コード 0、`ok: true`。未導入 Copilot を個別指定すると `agent_unconfigured`、存在しない作業場所なら `selector_not_found` で、どちらも終了コード 1。
- [読み取り専用チェック](model-check.md) に上記の実応答4種を入力しすべて非成功になった。未認証の応答に対し、呼び出し側が終了コードを誤って 0 と渡した場合も `ORCA_NOT_OK`。認証済み成功応答は未取得。
- 通常シェルから送信元を持たず行った起動要求は `no_active_sender_terminal`。Orca 管理端末から未導入 Copilot を指定した要求は `not_installed`、`effectsApplied: false`。この拒否はモデルの可否判定ではない。別の Agent に切り替えず終了した。
