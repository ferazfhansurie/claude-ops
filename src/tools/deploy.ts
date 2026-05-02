import { z } from "zod";
import type { ClaudeOpsConfig } from "../lib/config.js";
import { sshRun } from "../lib/ssh.js";
import { checkPermission } from "../lib/permissions.js";
import { AuditLogger } from "../lib/audit.js";

export const deploySchema = {
  server: z.string().min(1).describe("Server name. Must have a 'deploy' recipe configured."),
  timeout_seconds: z
    .number()
    .int()
    .positive()
    .max(1800)
    .optional()
    .default(300)
    .describe("Wall-clock timeout for the deploy. Default 300s. Max 1800s (30 min)."),
};

export function deployToolFactory(config: ClaudeOpsConfig, audit: AuditLogger) {
  return async (args: { server: string; timeout_seconds?: number }) => {
    const server = config.servers[args.server];
    if (!server) {
      return errorResult(`Unknown server '${args.server}'.`);
    }

    if (!server.deploy) {
      return errorResult(
        `Server '${args.server}' has no deploy recipe. Add 'deploy:' under this server in ~/.claude-ops/config.yaml.`,
      );
    }

    const decision = checkPermission(server, "deploy", server.deploy);
    if (!decision.allowed) {
      audit.log({
        server: args.server,
        action: "deploy",
        command: server.deploy,
        blocked: true,
        reason: decision.reason,
      });
      return errorResult(decision.reason ?? "Blocked.");
    }

    const timeoutMs = (args.timeout_seconds ?? 300) * 1000;
    const result = await sshRun(args.server, server.deploy, {
      timeoutMs,
      maxOutputChars: 500_000,
    });

    audit.log({
      server: args.server,
      action: "deploy",
      command: server.deploy,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      truncated: result.truncated,
    });

    const status = result.exitCode === 0 ? "✓ deploy succeeded" : `✗ deploy failed (exit ${result.exitCode})`;
    const body = [
      `${status} on ${args.server} in ${(result.durationMs / 1000).toFixed(2)}s`,
      `recipe: ${server.deploy}`,
      result.truncated ? `truncated: yes` : null,
      "",
      "─── stdout ───",
      result.stdout || "(empty)",
      "",
      "─── stderr ───",
      result.stderr || "(empty)",
    ]
      .filter(Boolean)
      .join("\n");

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
