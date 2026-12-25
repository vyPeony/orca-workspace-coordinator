import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';

// 配布 Clone の Git 管理領域に置き、作業ツリーの検査を妨げない。
export function acquireDistributionLock(dotGit) {
  const path = join(dotGit, 'owc-operation.lock');
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('別の更新または初期化が進行中か、ロックが残っています。docs/update.md を参照してください。');
  }

  const owner = lstatSync(path, { bigint: true });
  return () => {
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!current?.isDirectory() || current.dev !== owner.dev || current.ino !== owner.ino ||
        current.birthtimeNs !== owner.birthtimeNs) return;
    // 再帰削除しない。残存ロックや他のプロセスが取得したロックは回収しない。
    rmdirSync(path);
  };
}
