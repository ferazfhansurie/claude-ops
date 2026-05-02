import { z } from "zod";
import type { ClaudeOpsConfig } from "../lib/config.js";
import { sshRead } from "../lib/ssh.js";
import { checkPermission } from "../lib/permissions.js";
import { AuditLogger } from "../lib/audit.js";

export const readSchema = {
  server: z.string().min(1).describe("Server name."),
  path: z.string().min(1).describe("Absolute path to the remote file to read."),
};

export function readToolFactory(config: ClaudeOpsConfig, audit: AuditLogger) {
  return async (args: { server: string; path: string }) => {
    const server = config.servers[args.server];
    if (!server) {
      return errorResult(`Unknown server '${args.server}'.`);
    }

    const decision = checkPermission(server, "read");
    if (!decision.allowed) {
      audit.log({
        server: args.server,
        action: "read",
        command: args.path,
        blocked: true,
        reason: decision.reason,
      });
      return errorResult(decision.reason ?? "Blocked.");
    }

    const start = Date.now();
    try {
      const content = await sshRead(args.server, args.path);
      audit.log({
        server: args.server,
        action: "read",
        command: args.path,
        exitCode: 0,
        durationMs: Date.now() - start,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: `─── ${args.server}:${args.path} (${content.length} chars) ───\n${content}`,
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      audit.log({
        server: args.server,
        action: "read",
        command: args.path,
        exitCode: 1,
        durationMs: Date.now() - start,
        reason: message,
      });
      return errorResult(message);
    }
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}
