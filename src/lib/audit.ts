import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export interface AuditEntry {
  ts: string;
  server: string;
  action: string;
  command?: string;
  exitCode?: number | null;
  durationMs?: number;
  truncated?: boolean;
  blocked?: boolean;
  reason?: string;
}

export class AuditLogger {
  private path: string;

  constructor(homeDir: string) {
    this.path = join(homeDir, "audit.log");
    if (!existsSync(dirname(this.path))) {
      mkdirSync(dirname(this.path), { recursive: true });
    }
  }

  log(entry: Omit<AuditEntry, "ts">): void {
    const full: AuditEntry = {
      ts: new Date().toISOString(),
      ...entry,
    };
    try {
      appendFileSync(this.path, JSON.stringify(full) + "\n");
    } catch {
      // never fail the actual operation because audit logging failed
    }
  }
}
