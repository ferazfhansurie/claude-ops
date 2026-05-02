import { z } from "zod";
import type { ClaudeOpsConfig } from "../lib/config.js";
import { sshRun } from "../lib/ssh.js";
import { checkPermission } from "../lib/permissions.js";
import { AuditLogger } from "../lib/audit.js";

export const runSchema = {
  server: z.string().min(1).describe("Server name (matches Host in ~/.ssh/config or claude-ops config)."),
  command: z
    .string()
    .min(1)
    .max(8000)
    .describe("Shell command to run on the remote host. Use && / ; / | freely — runs through the user's default remote shell."),
  cwd: z
    .string()
    .optional()
    .describe("Optional remote working directory. Will `cd` into this before running the command."),
  timeout_seconds: z
    .number()
    .int()
    .positive()
    .max(600)
    .optional()
    .default(30)
    .describe("Wall-clock timeout in seconds. Process is killed if it exceeds this. Max 600."),
};

export function runToolFactory(config: ClaudeOpsConfig, audit: AuditLogger) {
  return async (args: {
    server: string;
    command: string;
    cwd?: string;
    timeout_seconds?: number;
  }) => {
    const server = config.servers[args.server];
    if (!server) {
      return errorResult(`Unknown server '${args.server}'. Use \`servers\` to list configured servers.`);
    }

    const decision = checkPermission(server, "run", args.command);
    if (!decision.allowed) {
      audit.log({
        server: args.server,
        action: "run",
        command: args.command,
        blocked: true,
        reason: decision.reason,
      });
      return errorResult(`Blocked by permission profile: ${decision.reason}`);
    }

    const timeoutMs = (args.timeout_seconds ?? 30) * 1000;
    const result = await sshRun(args.server, args.command, {
      cwd: args.cwd,
      timeoutMs,
    });

    audit.log({
      server: args.server,
      action: "run",
      command: args.command,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      truncated: result.truncated,
    });

    const header = [
      `server:    ${args.server}`,
      `exit:      ${result.exitCode}${result.signal ? ` (signal ${result.signal})` : ""}`,
      `duration:  ${(result.durationMs / 1000).toFixed(2)}s`,
      result.truncated ? `truncated: yes (output exceeded limit)` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const body = [
      header,
      "",
      "─── stdout ───",
      result.stdout || "(empty)",
      "",
      "─── stderr ───",
      result.stderr || "(empty)",
    ].join("\n");

    return {
      isError: result.exitCode !== 0,
      content: [{ type: "text" as const, text: body }],
    };
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}
