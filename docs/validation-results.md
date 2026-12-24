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
- この無認証試験では Desktop、Bot からの Skill 認識、実際の AI Worker 起動、モデル強制、Copilot、Windows は未確認。

### 追加実証：既存 Git Worktree を束ねる

別の隔離ホームで、非 Git 親 Atlas の下に Client、Server、Common、別製品に Other を用意した。`--member` 拒否後、各 Git の Worktree が増えていないことを確認した。代わりに Git で案件 X に Client と Server、案件 Y に Client だけを作った。Client は main、Server は別コミットの develop を使用。各子のルート・ブランチ・開始 SHA は期待値と一致し、Common は含まれなかった。

案件の親は通常の `repo add` では拒否された。`--kind folder` を指定すると両方を登録できた。ランタイムを再起動後、保存したセレクターの `worktree show` は各親を返し、応答中に別製品名はなかった。内部での全件取得を否定する証拠ではない。`terminal create --worktree` で日本語と空白を含む両方の親から開始し、子の Git ブランチが X と Y で異なることを端末内で確認した。全 Git 作業場所で未追跡・未コミット変更なし。

これは [既存 Worktree を束ねる代替手順](operations.md) の検証であり、Orca 純正の Multi-Repo 作成、子の Source Control 統合、AI Worker の配置を証明しない。

### 配布物の部分検査

`node --test tests/distribution.test.mjs` は Ubuntu の開発ツリーと、台帳テンプレート・架空例・テストだけを ZIP 展開した日本語と空白入りの別パスで成功。隔離コピーに①例示モデルの混入、②削除可への変化、③リンク切れをそれぞれ入れると検査は失敗した。旧版から作った個人台帳のバイト列は変化しなかった。Bot 規則の移行、Windows での展開、正式リリース全体は未試験。

### 推論強度の確認範囲

Linux 版の `orca-ide orchestration worker-start --help` は `--effort` を表示し、`--model` の併用を要求する。照会が成功した対象モデルの `efforts` に指定値があるかを確認してから使う。未認証の候補や既定値からは決めない。`--terminal` での既存端末利用と同時指定しない。要求値、実効表示、実際の推論は別々に判定する。認証付きの結果は末尾に記載。

### 追加実証：モデルが表示されても止めるべき場合

- 外部通信と既存の認証を遮断し、Codex CLI 0.180.0 の実行ファイルだけを読み取り専用で公開。`agent installed` では Codex が検出されたが、作業場所を指定したモデル照会は終了コード 1、`ok: false`、`model_catalog_unavailable`。未ログインでもエラー内のモデル候補は空ではなかった。**文字列の検索だけで起動を許可してはいけない。**
- 同一 Workspace で `--agent` を省いた一括照会は、Codex の項目に未ログインのエラーと空のモデル配列があっても終了コード 0、`ok: true`。未導入 Copilot を個別指定すると `agent_unconfigured`、存在しない作業場所なら `selector_not_found` で、どちらも終了コード 1。
- [読み取り専用チェック](model-check.md) に上記の実応答4種を入力しすべて非成功になった。未認証の応答に対し、呼び出し側が終了コードを誤って 0 と渡した場合も `ORCA_NOT_OK`。この段階では認証済み成功応答は未取得。
- 通常シェルから送信元を持たず行った起動要求は `no_active_sender_terminal`。Orca 管理端末から未導入 Copilot を指定した要求は `not_installed`、`effectsApplied: false`。この拒否はモデルの可否判定ではない。別の Agent に切り替えず終了した。

## 認証付き試験：端末を再利用したときの完了報告

Ubuntu、Orca Linux server 1.4.321、Codex CLI 0.180.0 の隔離環境で架空の Git 作業場所を使用。Copilot・Windows・構造化 Chat の結果ではない。

- 個別照会で得たモデルを配布用検査が `LISTED` と判定。新規端末で `low` と `medium` を明示し、要求値・実効表示とクライアントのターン記録が一致。別々の Worktree で新規と再利用を並行し、作業場所とブランチを実出力で確認。初回は補助実行ファイル不足で `ready` の後に失敗したため、同梱ファイルを追加して再試験した。
- 同じ端末の再利用ではモデルと Effort の要求値・実効表示が `null`。クライアント側は同じモデル・`low` を維持したが、全経路の強制や推論側の保証にはならない。
- 追加試験では初回に場所とブランチ、後続に短縮 SHA だけを報告させ、初回分を再割当前に外部の票に保存した。

|旧 Dispatch の照会時点|観測|
|---|---|
|再利用前|`worker-read` で初回のコマンド結果を取得|
|同じ端末で後続完了後、再起動前|旧 ID の読み取りにも後続の短縮 SHA が含まれた|
|サーバー再起動後|旧 ID は `worker_identity_changed`。後続 ID は読み取り可能。前後の完了報告はどちらもタスク結果と Coordinator 受信箱で突合できた|

[復元手順](operations.md) では、別々の Task と Dispatch を組み合わせた照合は一致せず、最新 1 件だけでは古い通知を取得できなかった。通知の不在から作業失敗を推定しない。別の新規端末で同じ二段階の試験を行い、後続完了後に `worker-release` で端末だけを解放した。サーバーを再起動せずに旧 ID が同じエラーへ変化し、後続 ID は読み取れた。両方の完了報告は解放前と一致した。再起動は必要条件ではない。自動解放や他の実行方式については未確認。

### 複数リポジトリの変更：通常フォルダを使った限定代替

Ubuntu の隔離した Orca サーバーと認証済み Codex を使った。Client の main と Server の develop から同じ案件用の別々の Git Worktree を作り、日本語と空白を含む案件 X の親を `--kind folder` で登録。案件 Y は同じ Client の別 Worktree で、保護用の未追跡ファイルを置いた。

1. 事前に両方の JSON で `schema` が 1 であり、期待値 2 の検査がどちらも不合格になることを確認した。
2. 親をセレクターで明示して 1 人の Worker を起動した。実行記録は指定した Luna・`low` と一致。Worker が親の位置、子のブランチと変更前の状態を確認して、Client の要求と Server の受理設定を変更した。
3. 完了後に別途検査し、両方とも `schema` の 1 バイトだけが変わった。子ごとの `git diff --check`、開始 SHA 一致、ステージ済み変更なしを確認。元の両作業場所と案件 Y のファイルは未追跡分を含めて不変。完了通知とタスク結果も照合した。

親の登録は作業場所の指定であり、読取範囲の強制ではない。変更対象は架空の設定データのみ。純正 Multi-Repo の自動生成、ソースのビルド、Windows の Copilot は未検証。

### 途中再開：一方だけ完了した案件

別の Orca データ領域と新規 Luna セッションで、架空の案件 Z の外部票だけを渡した。過去の会話は渡さず、同じ試験用 Codex 認証を利用した。票には対象親・子のブランチと開始 SHA・完了条件・変更許可・停止条件だけを書き、どちらが完了済みかは伏せた。

Client は変更済みでステージ済み、Server は対象ファイルだけ未着手で、別のステージ済みファイルと未追跡ファイルがあった。Worker は親での Git 操作と相対パスの解決にいったん失敗した後、子の状態を個別に確認し直し、Server の対象だけを更新した。完了後に両方の HEAD と `git ls-files -s` が事前と一致し、試験領域の Git 管理情報を除くファイルの比較でも Server の対象の 1 バイトだけが変わった。既存の差分を再ステージしていない。

これは変更を許された対象が既存差分と重ならないケース。未完了の対象自体に未保存変更がある場合の自動編集は許可しない。認証履歴の完全消失や既存セッションの再接続を試したものではない。

### 競合時：報告成功と案件完了を区別する

案件 Z の変更を残し、新しい票では両方の `schema` を 3 にするよう依頼した。ただし未着手のファイルだけを変更できる条件を付けた。別の新規セッションは Client のステージ済み変更と Server の未ステージ変更を検出して編集を保留した。事前事後で対象を含む作業ファイル、両方の HEAD とインデックスの項目は不変だった。

Orca は `worker_done` と `succeeded` を返したが、両方の値は 2 のまま。**保護試験は合格、変更案件は未完了**。票は active に残す。指示遵守を観測した一例であり、書き込みを強制的に防ぐ機能ではない。

## 起動前拒否：Desktop 版の新規端末のみ

Orca 1.4.321 の Linux サーバー版は `plugin list` に対し Plugin サービス利用不可と応答。そこで同版の Desktop 配布物を照合・展開し、外部ネットワーク、通常のホーム、認証、実画面を共有しない使い捨ての Linux 名前空間と仮想画面で比較した。内側の Electron サンドボックスはこの隔離試験に限って無効であり、通常環境向けの構成ではない。試験用 Plugin は配布しない。

|試験|観測|
|---|---|
|`plugin dev hook` の模擬イベント|通過指定は `continue`、明示拒否は `deny`。`onError: deny` で例外・2 秒の時間切れも `deny`。これは判定だけで、端末は起動しない。|
|実際の `worker-start --full --json`、拒否用 Plugin 有効|終了コード 1、`ok: true`、`result.state: failed`、`failedStage: terminal_create`。拒否理由を確認。直後の Codex プロセスは 0。Run・Task・Dispatch ID が発行され、要求・実効のモデルと Effort は一致していた。|
|同じ起動条件で Plugin 無効|拒否されず Codex プロセスが 1 つ起動。`starting`、`awaiting_agent`、対話待ち。認証・推論の成功は試していない。|

この試験は通常のコマンドを一律拒否した。特定モデルだけを安全に許可する検査ではない。例外・時間切れ時の結果と、Plugin 自体が無効な場合を区別する。既存端末、復元、構造化 Chat、Windows の Copilot にこの結果を適用しない。

### Copilot 端末に渡る引数の比較

同版の隔離 Desktop に Linux 版 Copilot CLI 1.0.129 を読み取り専用で置いた。空のホームと架空 Git を毎回用意し、`agent.launch.before` に届いたコマンドの形だけを数えて全件拒否した。認証・外部通信・推論なし。モデル文字列は両試験で同じ検査用入力に固定し、Copilot 契約での利用可否とは区別した。

|Orca の新規 `worker-start`|指定モデルの一致|`--reasoning-effort low`|Copilot の `--agent`|Workspace ID|
|---|---|---|---|---|
|`--agent copilot --model … --effort low`|1 件|検出|未検出|あり|
|`--agent copilot --model …`|1 件|未検出|未検出|あり|

両方ともフックの拒否理由を確認し、`failedStage` は `terminal_create`。直後の Copilot プロセスは 0。省略時に他の推論強度が付いたか、Workspace ID が正しいかはこの検査では判定しない。試験用の文字列検査はシェルの構文解析器ではなく、許可判定には使わない。

別経路の `agent launch --surface terminal` は `agent_session_operation_unknown`。明示拒否を示す応答がなく、直後にプロセスが見えないだけでは拒否成功としない。再送せず未確認とする。
