import { z } from "zod";
import type { ClaudeOpsConfig } from "../lib/config.js";
import { sshWrite } from "../lib/ssh.js";
import { checkPermission } from "../lib/permissions.js";
import { AuditLogger } from "../lib/audit.js";

export const writeSchema = {
  server: z.string().min(1).describe("Server name."),
  path: z.string().min(1).describe("Absolute path to the remote file to write."),
  content: z
    .string()
    .max(2_000_000)
    .describe("Full file contents. Atomic write — temp file then mv."),
  mode: z
    .string()
    .optional()
    .describe("Optional chmod mode (e.g. '600', '755'). Applied to the temp file before mv."),
};

export function writeToolFactory(config: ClaudeOpsConfig, audit: AuditLogger) {
  return async (args: {
    server: string;
    path: string;
    content: string;
    mode?: string;
  }) => {
    const server = config.servers[args.server];
    if (!server) {
      return errorResult(`Unknown server '${args.server}'.`);
    }

    const decision = checkPermission(server, "write");
    if (!decision.allowed) {
      audit.log({
        server: args.server,
        action: "write",
        command: args.path,
        blocked: true,
        reason: decision.reason,
      });
      return errorResult(decision.reason ?? "Blocked.");
    }

    const start = Date.now();
    try {
      await sshWrite(args.server, args.path, args.content, { mode: args.mode });
      audit.log({
        server: args.server,
        action: "write",
        command: args.path,
        exitCode: 0,
        durationMs: Date.now() - start,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: `✓ Wrote ${args.path} on ${args.server} (${args.content.length} chars${args.mode ? `, mode ${args.mode}` : ""}).`,
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      audit.log({
        server: args.server,
        action: "write",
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
