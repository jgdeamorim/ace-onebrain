import fs from "node:fs";
import path from "node:path";
import { getBrainAppPath } from "@/paths/paths";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TrajectoryStep {
  toolName: string;
  input: unknown;
  output: unknown;
  durationMs: number;
  status: "success" | "error" | "aborted";
  worktreePath?: string;
  cycleId?: string;
  generatedBy?: string;
}

export interface TrajectoryRecord {
  id: string;
  chatId: number;
  requestId: string;
  appPath: string;
  steps: TrajectoryStep[];
  status: "active" | "done" | "aborted" | "error";
  createdAt: string;
  updatedAt: string;
}

// ─── TrajectoryRecorder ───────────────────────────────────────────────────────

export class TrajectoryRecorder {
  private record: TrajectoryRecord;
  private filePath: string;
  private locked = false;
  private stepStartedAt: number | null = null;

  constructor(chatId: number, requestId: string, appPath: string) {
    const id = `${chatId}-${requestId.slice(0, 8)}`;
    this.record = {
      id,
      chatId,
      requestId,
      appPath,
      steps: [],
      status: "active",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const trajDir = path.join(appPath, ".brain", "trajectories");
    fs.mkdirSync(trajDir, { recursive: true });
    this.filePath = path.join(trajDir, `${id}.trajectory.json`);
    this.flush();
  }

  lock(): void {
    this.locked = true;
    this.stepStartedAt = Date.now();
  }

  recordStep(
    toolName: string,
    input: unknown,
    output: unknown,
    status: TrajectoryStep["status"],
    opts?: { worktreePath?: string; cycleId?: string; generatedBy?: string },
  ): void {
    const durationMs =
      this.stepStartedAt !== null ? Date.now() - this.stepStartedAt : 0;
    this.stepStartedAt = null;

    this.record.steps.push({
      toolName,
      input,
      output,
      durationMs,
      status,
      ...opts,
    });
    this.record.updatedAt = new Date().toISOString();
    this.flush();
  }

  release(finalStatus: TrajectoryRecord["status"] = "done"): void {
    this.locked = false;
    this.stepStartedAt = null;
    this.record.status = finalStatus;
    this.record.updatedAt = new Date().toISOString();
    this.flush();
  }

  private flush(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.record, null, 2));
    } catch {
      // Non-fatal: trajectory is best-effort
    }
  }

  getRecord(): Readonly<TrajectoryRecord> {
    return this.record;
  }

  /**
   * Startup cleanup: mark any active trajectory files as aborted.
   * Call once at app startup to handle crash/force-quit orphans.
   */
  static startupCleanup(appPath: string): void {
    try {
      const trajDir = path.join(appPath, ".brain", "trajectories");
      if (!fs.existsSync(trajDir)) return;

      const files = fs.readdirSync(trajDir).filter((f) =>
        f.endsWith(".trajectory.json"),
      );

      for (const file of files) {
        const filePath = path.join(trajDir, file);
        try {
          const raw = fs.readFileSync(filePath, "utf-8");
          const record: TrajectoryRecord = JSON.parse(raw);
          if (record.status === "active") {
            record.status = "aborted";
            record.updatedAt = new Date().toISOString();
            fs.writeFileSync(filePath, JSON.stringify(record, null, 2));
          }
        } catch {
          // Skip malformed files
        }
      }
    } catch {
      // Non-fatal
    }
  }
}
