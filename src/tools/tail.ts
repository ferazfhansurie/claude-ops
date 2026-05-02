import { z } from "zod";
import type { ClaudeOpsConfig } from "../lib/config.js";
import { sshTail } from "../lib/ssh.js";
import { checkPermission } from "../lib/permissions.js";
import { AuditLogger } from "../lib/audit.js";

export const tailSchema = {
  server: z.string().min(1).describe("Server name."),
  target: z
    .string()
    .min(1)
    .describe(
      "What to tail. Either a file path (e.g. '/var/log/syslog') or a systemd unit prefixed with 'journal:' (e.g. 'journal:nginx').",
    ),
  lines: z
    .number()
    .int()
    .positive()
    .max(2000)
    .optional()
    .default(100)
    .describe("Number of trailing lines to fetch. Default 100. Max 2000."),
};

export function tailToolFactory(config: ClaudeOpsConfig, audit: AuditLogger) {
  return async (args: { server: string; target: string; lines?: number }) => {
    const server = config.servers[args.server];
    if (!server) {
      return errorResult(`Unknown server '${args.server}'.`);
    }

    const decision = checkPermission(server, "tail");
    if (!decision.allowed) {
      audit.log({
        server: args.server,
        action: "tail",
        command: args.target,
        blocked: true,
        reason: decision.reason,
      });
      return errorResult(decision.reason ?? "Blocked.");
    }

    const lines = args.lines ?? 100;
    const { stream } = sshTail(args.server, args.target, { lines, follow: false });

    let stdout = "";
    let stderr = "";
    const start = Date.now();

    return await new Promise<{
      isError?: boolean;
      content: { type: "text"; text: string }[];
    }>((resolve) => {
      const cap = 200_000;
      stream.stdout?.on("data", (b: Buffer) => {
        if (stdout.length < cap) stdout += b.toString("utf8").slice(0, cap - stdout.length);
      });
      stream.stderr?.on("data", (b: Buffer) => {
        if (stderr.length < cap) stderr += b.toString("utf8").slice(0, cap - stderr.length);
      });

      const timer = setTimeout(() => {
        try {
          stream.kill("SIGTERM");
        } catch {
          /* ignore */
        }
      }, 30_000);
      timer.unref();

      stream.on("close", (exitCode) => {
        clearTimeout(timer);
        audit.log({
          server: args.server,
          action: "tail",
          command: args.target,
          exitCode,
          durationMs: Date.now() - start,
        });

        const body = [
          `server:  ${args.server}`,
          `target:  ${args.target}`,
          `lines:   ${lines}`,
          "",
          "─── output ───",
          stdout || "(empty)",
          stderr ? `\n─── stderr ───\n${stderr}` : "",
        ].join("\n");

        resolve({
          isError: exitCode !== 0,
          content: [{ type: "text", text: body }],
        });
      });
    });
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}
