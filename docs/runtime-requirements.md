# 配布ツールの動作条件

| 操作 | Node.js | Git |
| --- | --- | --- |
| `Setup.cmd` / `Dashboard.cmd` / `Trial.cmd` | 26.0.0 以上 | 試験時は 2.50.0 以上 |
| 旧方式 `node ./tools/init.mjs`（`--dry-run`・Orca 自動入力を含む） | 22.0.0 以上 | 2.50.0 以上 |
| `Update.cmd` / `node ./tools/update.mjs`（`--check` を含む） | 22.0.0 以上 | 2.50.0 以上 |
| `Rollback.cmd` / `node ./tools/update.mjs --rollback` | 22.0.0 以上 | 2.50.0 以上（通信なし） |
| `Doctor.cmd` / `node ./tools/doctor.mjs` | 同じ条件で診断 | 同じ条件で診断 |

正式版を使う。Node.js は `vX.Y.Z`、Git は `git version X.Y.Z` または `git version X.Y.Z.windows.N` の版表示に対応する。開発版・出力が空・独自の接尾辞など、判定できない版は対応扱いにしない。これは**配布側が保守的に定めた下限**であり、その版での実機合格や、下限未満で個々の機能が動かないことを意味しない。任意の単体補助 CLI の最小対応版は別途未確認。

PowerShell では `Get-Command node,git` で意図した出所を確認し、`node --version` と `git --version` を個別に実行する。`.cmd` はカレントディレクトリ外の PATH 上の `node.exe` を使う。Node.js を見つけられないか、版を確認できない場合、古い Node.js では解析できない可能性がある `.mjs` を起動する前に必要条件を案内する。直接 CLI の構文自体を読めない古い版では、JavaScript の診断も実行できないため、`.cmd` または個別の版表示を使う。

初期化では入力と書き込みの前に Git を照会する。更新・差分確認・切り戻しでは、配布コピーの基本確認後、最初の Git 操作を版照会にする。版照会は、以後の更新と同じ Git 本体・安全用オプション・分離した環境で行い、取得、ref の操作、チェックアウトより先に判定する。条件不足なら `--check` でも取得せず、`FETCH_HEAD` も更新しない。版のために Git の設定を変更しない（既存の URL 書き換え・改行設定の読み取り確認は維持）。Git 本体は実行時の作業ディレクトリ外にある絶対 PATH 項目から選ぶ。`--help` は Git を起動しない。

前提不足の案内が出たら、別のツールへ自動で切り替えずに止める。意図した Node.js/Git を使えることを確認してから同じ操作を再実行する。Node.js を使わず台帳を作るなら [手動コピー](../README.md#3-製品の台帳を作る)、配布物の差し替えだけなら [別フォルダへの ZIP 展開](update.md) を選べる。既存の台帳と Bot はそのまま使う。

## 下限を決めた根拠（配布コードからの棚卸し）

| 範囲 | 使っている機能・オプション |
| --- | --- |
| 配布 JavaScript の構文と標準 API | `.mjs` の ESM、`node:` 組み込み、`import.meta.url`、動的 `import()`、トップレベル `await`、optional chaining、nullish coalescing、`Object.fromEntries`、`String.matchAll` / `replaceAll`、`Array.at`。厳格な UTF-8 復号に `TextDecoder`、内容指紋に `crypto.createHash`、記録用の一時名に `crypto.randomUUID` を使用。 |
| ファイル・プロセス | `realpathSync.native`、`statSync` / `lstatSync` の `throwIfNoEntry: false`、`lstatSync` の `bigint`、排他作成・`fsyncSync`・名前変更、`readline`、子プロセスの終了コード・タイムアウト・出力制限。Linux の台帳公開は別途 [Python と renameat2](initialize.md) の条件がある。 |
| 初期化・Bot 規則の比較に使う Git | `--no-optional-locks`、`-C`、ルート/管理領域照会の `rev-parse --show-toplevel` / `--git-common-dir` / `--verify`、`symbolic-ref`、`show-ref --verify`。別の規則比較 CLI は `ls-tree`、`cat-file`、`ls-files --stage -z`、`diff --no-index` 等を使用。 |
| 更新・確認に使う Git | `--no-pager` / `--no-optional-locks` / `--no-replace-objects`、`config --no-includes --null`、`remote get-url --all`、`symbolic-ref --no-recurse`、`merge-base --is-ancestor`、`status --porcelain=v1 -z --ignored=matching --ignore-submodules=none`、`ls-files -v -z`、`ls-tree -r -z`、`diff --name-status -z --no-renames --no-ext-diff --no-textconv`。取得は `fetch --no-tags --no-recurse-submodules --no-auto-maintenance --no-write-commit-graph --refmap=`。 |
| 更新・巻き戻しの書き込みに使う Git | `update-ref --no-deref --stdin`（`verify` / `create` / `update` / `delete`）、`switch --detach` / `--no-guess` と `--no-overwrite-ignore`、`merge --ff-only --no-autostash --no-overwrite-ignore --no-edit`。更新時はフック・fsmonitor を無効にし、`GIT_NO_LAZY_FETCH`、プロトコル制限、`fetch.fsckObjects` 等を併用する。 |

Node.js は構文と標準 API をまとめて扱うため 22 系から、Git は単一コマンドの初出ではなく安全オプションを組み合わせた更新・復旧の運用単位で 2.50 系からと定めた。版確認は最初の足切りであり、カスタムビルドでの全オプション対応や Windows の TLS・ファイル操作までは保証しない。既存の Clone・履歴・クリーン状態の検査は別に行う。

## 実測と未確認

- Ubuntu 26.04.1 LTS：実際の Node.js 26.12.1 / Git 2.53.0 で、架空の台帳・ローカルの Git fixture を使った全テストを実行。初期化とドライラン、更新と `--check`、通信なしの切り戻し・復帰、Doctor を確認した。実際の GitHub や認証済みの Orca/Copilot は使っていない。
- 境界・未対応・版不明は版表示を合成したテスト。Git 版検査が安全用の引数と環境で一度だけ実行され、未対応時に Git の取得情報・ref・HEAD・index も台帳も変わらないことを確認した。境界での後続処理は Ubuntu 上の Git 2.53.0 で実行した。
- Node.js 22.0.0 / Git 2.50.0 そのもの、Windows 11 の `.cmd` 実行は未確認。Ubuntu では `.cmd` の起動順を静的に検査し、先行検査の `.cjs` 自体は架空の版表示で実行した。Windows での確認は隔離した試用コピーで、前提不足時の停止・終了コード・作業ファイルと Git 状態の不変を先に照合する。
