import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const SQLITE_BUSY = 5;

// 放在用户目录：各任务的 TMPDIR 和代码副本可能不同，锁必须是同一份。
export const DEFAULT_LOCK_PATH = join(
  homedir(),
  ".deepwrite-verify",
  "typecheck-lock.sqlite"
);

/**
 * 全机同一时间只让一个持有者执行 action，其余排队。
 * 锁是 SQLite 独占事务，持有进程崩溃或被杀时由系统释放，不留死锁。
 * 锁文件用不了时（如只读沙盒）提示后直接执行，不挡住检查。
 */
export async function withTypecheckLock(
  action,
  { lockPath = DEFAULT_LOCK_PATH, pollMs = 1000, log = console.error } = {}
) {
  let database;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    await mkdir(dirname(lockPath), { recursive: true });
    database = new DatabaseSync(lockPath, { timeout: 0 });
    let waitingSince;
    while (!tryLock(database)) {
      if (waitingSince === undefined) {
        waitingSince = performance.now();
        log("[typecheck] 本机另一份类型检查正在跑，排队等待，不要重复启动。");
      }
      await delay(pollMs);
    }
    if (waitingSince !== undefined) {
      const seconds = ((performance.now() - waitingSince) / 1000).toFixed(0);
      log(`[typecheck] 排队 ${seconds} 秒，开始检查。`);
    }
  } catch (error) {
    database?.close();
    database = undefined;
    log(`[typecheck] 排队锁不可用，直接检查：${error.message}`);
  }
  try {
    return await action();
  } finally {
    database?.close();
  }
}

function tryLock(database) {
  try {
    database.exec("BEGIN EXCLUSIVE");
    return true;
  } catch (error) {
    if (error.errcode === SQLITE_BUSY) return false;
    throw error;
  }
}
