import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import log from "electron-log";
import type { RedisClientType } from "redis";

const logger = log.scope("worktree_manager");

// ─── GitMutex: serializes all Git write operations (M47: index.lock risk) ────

class GitMutex {
  private queue: Array<() => void> = [];
  private locked = false;

  async acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const tryAcquire = () => {
        if (!this.locked) {
          this.locked = true;
          resolve(() => {
            this.locked = false;
            const next = this.queue.shift();
            if (next) next();
          });
        } else {
          this.queue.push(tryAcquire);
        }
      };
      tryAcquire();
    });
  }
}

const gitMutex = new GitMutex();

// ─── Utils ────────────────────────────────────────────────────────────────────

function spawnGit(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("git", args, { cwd });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`git ${args[0]} failed (code ${code}): ${stderr.trim()}`));
    });
  });
}

// ─── WorktreeManager ─────────────────────────────────────────────────────────

export interface WorktreeStatus {
  cycleId: string;
  branch: string;
  worktreePath: string;
  status: "creating" | "active" | "cleaning" | "done" | "aborted";
  createdAt: string;
}

export class WorktreeManager {
  private redis: RedisClientType | null;
  private pendingCleanupKey = "onebrain:worktree:pending_cleanup";

  constructor(redis: RedisClientType | null = null) {
    this.redis = redis;
  }

  private worktreeDir(appPath: string, cycleId: string): string {
    return path.join(appPath, ".brain", "worktrees", cycleId);
  }

  private redisKey(cycleId: string): string {
    return `ace:worktree:${cycleId}:status`;
  }

  async createWorktree(
    appPath: string,
    cycleId: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const worktreePath = this.worktreeDir(appPath, cycleId);
    const branch = `onebrain/cycle/${cycleId}`;

    const status: WorktreeStatus = {
      cycleId,
      branch,
      worktreePath,
      status: "creating",
      createdAt: new Date().toISOString(),
    };

    // Track in Redis (M47: source of truth)
    await this.setRedisStatus(cycleId, status);

    if (signal?.aborted) throw new Error("Aborted before worktree creation");

    // GitMutex: serialize write (M47: index.lock prevention)
    const release = await gitMutex.acquire();
    try {
      fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
      await spawnGit(["worktree", "add", "-b", branch, worktreePath], appPath);
    } finally {
      release();
    }

    // Symlink node_modules (M47: no copy — avoid file lock + disk overhead)
    const rootNodeModules = path.join(appPath, "node_modules");
    const worktreeNodeModules = path.join(worktreePath, "node_modules");
    if (fs.existsSync(rootNodeModules) && !fs.existsSync(worktreeNodeModules)) {
      fs.symlinkSync(rootNodeModules, worktreeNodeModules, "dir");
    }

    status.status = "active";
    await this.setRedisStatus(cycleId, status);
    logger.info(`Worktree created: ${worktreePath}`);
    return worktreePath;
  }

  async cleanupWorktree(
    appPath: string,
    cycleId: string,
    finalStatus: "done" | "aborted" = "done",
  ): Promise<void> {
    const worktreePath = this.worktreeDir(appPath, cycleId);
    const branch = `onebrain/cycle/${cycleId}`;

    await this.setRedisStatus(cycleId, {
      cycleId,
      branch,
      worktreePath,
      status: "cleaning",
      createdAt: new Date().toISOString(),
    });

    const release = await gitMutex.acquire();
    try {
      await spawnGit(["worktree", "remove", "--force", worktreePath], appPath);
      await spawnGit(["branch", "-D", branch], appPath).catch(() => {
        // Branch may already be deleted — non-fatal
      });
    } catch (err) {
      // Mark-and-Sweep (M47: if delete fails, register for next startupCleanup)
      logger.warn(`cleanupWorktree failed for ${cycleId}, scheduling retry:`, err);
      await this.addToPendingCleanup(cycleId, appPath);
    } finally {
      release();
    }

    await this.setRedisStatus(cycleId, {
      cycleId,
      branch,
      worktreePath,
      status: finalStatus,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Startup cleanup (M47: robust algorithm).
   * 1. git worktree prune
   * 2. List dirs in .brain/worktrees/
   * 3. Compare with `git worktree list --porcelain`
   * 4. rm -rf any dir not in Git's official list
   * 5. Process pending_cleanup list from Redis
   */
  async startupCleanup(appPath: string): Promise<void> {
    try {
      const release = await gitMutex.acquire();
      try {
        await spawnGit(["worktree", "prune"], appPath);

        // Get Git's official worktree list
        const porcelain = await spawnGit(
          ["worktree", "list", "--porcelain"],
          appPath,
        );
        const officialPaths = new Set(
          porcelain
            .split("\n")
            .filter((l) => l.startsWith("worktree "))
            .map((l) => l.replace("worktree ", "").trim()),
        );

        // Delete orphaned dirs not in Git's list
        const worktreesDir = path.join(appPath, ".brain", "worktrees");
        if (fs.existsSync(worktreesDir)) {
          for (const entry of fs.readdirSync(worktreesDir)) {
            const fullPath = path.join(worktreesDir, entry);
            if (!officialPaths.has(fullPath)) {
              fs.rmSync(fullPath, { recursive: true, force: true });
              logger.info(`Startup cleanup: removed orphan worktree ${fullPath}`);
            }
          }
        }
      } finally {
        release();
      }

      // Process Redis pending_cleanup list
      await this.processPendingCleanup(appPath);
    } catch (err) {
      logger.warn("startupCleanup error (non-fatal):", err);
    }
  }

  private async setRedisStatus(
    cycleId: string,
    status: WorktreeStatus,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        this.redisKey(cycleId),
        JSON.stringify(status),
        { EX: 86400 }, // 24h TTL
      );
    } catch {
      // Non-fatal
    }
  }

  private async addToPendingCleanup(
    cycleId: string,
    appPath: string,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.lPush(
        this.pendingCleanupKey,
        JSON.stringify({ cycleId, appPath }),
      );
    } catch {
      // Non-fatal
    }
  }

  private async processPendingCleanup(appPath: string): Promise<void> {
    if (!this.redis) return;
    try {
      let item: string | null;
      while ((item = await this.redis.lPop(this.pendingCleanupKey)) !== null) {
        const { cycleId } = JSON.parse(item) as { cycleId: string; appPath: string };
        await this.cleanupWorktree(appPath, cycleId, "aborted").catch(() => {
          // If it fails again, leave it — manual intervention needed
        });
      }
    } catch {
      // Non-fatal
    }
  }
}
