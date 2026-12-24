# 日常運用と復旧

## 依頼を受けたら

「Atlas の接続再試行の仕様を調べて」なら、PROJECT と REPOSITORIES から Client、Server の資料ディレクトリだけを選ぶ。Worker は実際の絶対パスを変数に入れ、原本を直接検索する。

```powershell
rg -n -i -g '*.md' -- 'retry|再試行' $clientDocs $serverDocs $knowledge
rg -n '^#{1,6} ' -- $sourceFile
```

該当段落だけ読み「Client / docs/network.md / 再試行 / 24–31行」の形で返す。資料間の矛盾は両方の根拠、更新時点と要判断点を提示。必要な場合だけ References の jira.md / confluence.md（リンク、短い概要、確認日）から許可された原資料を開く。アクセス不可なら未確認。全文コピーしない。

## 着手・引き継ぎ

1. 製品、案件、完了条件で active → completed の該当票を探す。新規のみ [TASK](../templates/workspace/TASK.md) から `Tasks/active/X.md` を作成。Coordinator を唯一の記録担当にする。重要な判断は [DECISION](../templates/workspace/DECISION.md) に理由、代替、見直し条件を残す。
2. 環境、Worktree セレクター、開始 SHA、ブランチ、モデルを照合。下の変数は台帳の実値に置き換える。Orca コマンドは対象 Bot の正しい Run 文脈で実行する。異なる Run に無理に接続しない。

```powershell
orca worktree show --worktree "$selector" --json
orca orchestration worker-show --dispatch "$dispatchId" --full --json
git -C "$checkout" status --short --branch --untracked-files=all
git -C "$checkout" rev-parse HEAD
```

3. 同じ依頼で現在のモデル・場所も確認できた自分の Worker なら、対応版では `orca orchestration send --to "dispatch:$dispatchId" --subject '追加確認' --body '変更せず残件だけ確認して'`。終了済みの場合は再開可否と新しい識別子も確認。状態不明や権限エラーなら重複起動しない。
4. 会話がなくても、票の目的・完了条件 → Decisions → 各 Worktree の現状と開始 SHA との差 → Outputs → 未解決と次手、の順で復元。旧 Dispatch が消えている場合は未完了分だけを既存作業場所の新規 Worker に渡し、旧 ID と再割当先を併記。パス不一致、他者の変更、作業中の可能性があれば止める。
5. 並行前に固定ビルド先、レジストリ、サービス、DB、固定ポート、Hyper-V、ライセンス枠を確認。衝突する操作は直列にし、予約者を票に記入。自動ロックはない。完了通知または質問で状況を更新し、詳細は `Outputs/X.md` に置く。

## 完了と片付けは別

受入条件・検証結果・残件を記録し completed へ。長期保管は archived へ移す。削除候補の判定は全メンバーで行う。

```powershell
git -C "$checkout" worktree list --porcelain
git -C "$checkout" status --porcelain=v1 --untracked-files=all
git -C "$checkout" status --short --ignored
git -C "$checkout" log --oneline "${integrationRef}..HEAD"
git -C "$checkout" rev-list --left-right --count 'HEAD...@{upstream}'
```

統合先は案件ごとに実際の反映先を指定。出力あり、上流なし、参照が古い、失敗、未保存成果物、使用中、共有リンク先不明なら保留。空の status だけで削除しない。Task Folder の削除は複数 checkout を失い得る。候補になってもブランチ・Worktree それぞれ明示承認まで保持。
