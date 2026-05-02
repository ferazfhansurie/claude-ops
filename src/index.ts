#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./lib/config.js";
import { AuditLogger } from "./lib/audit.js";
import { serversSchema, serversTool } from "./tools/servers.js";
import { runSchema, runToolFactory } from "./tools/run.js";
import { tailSchema, tailToolFactory } from "./tools/tail.js";
import { readSchema, readToolFactory } from "./tools/read.js";
import { writeSchema, writeToolFactory } from "./tools/write.js";
import { deploySchema, deployToolFactory } from "./tools/deploy.js";

const VERSION = "1.0.0";

async function main(): Promise<void> {
  const config = loadConfig();
  const audit = new AuditLogger(config.homeDir);

  const server = new McpServer({
    name: "claude-ops",
    version: VERSION,
  });

  server.registerTool(
    "servers",
    {
      title: "List servers",
      description:
        "List all servers claude-ops can reach. Pulls from your ~/.ssh/config (auto-discovered as read-only) plus any overrides in ~/.claude-ops/config.yaml. Shows permission profile, deploy recipe, and known log paths.",
      inputSchema: serversSchema,
    },
    async () => serversTool(config),
  );

  server.registerTool(
    "run",
    {
      title: "Run a command on a server",
      description:
        "Execute a shell command on a remote server via SSH. Inherits the user's ~/.ssh/config (works with cloudflared, Tailscale, bastion ProxyJump, custom ports — anything ssh already does in their terminal). Returns stdout, stderr, exit code, and duration.",
      inputSchema: runSchema,
    },
    async (args) => runToolFactory(config, audit)(args),
  );

  server.registerTool(
    "tail",
    {
      title: "Tail a log",
      description:
        "Fetch the last N lines from a remote log file or systemd journal. Use 'journal:<unit>' to target systemd (e.g. 'journal:nginx'), or pass an absolute file path. Non-streaming — returns a snapshot.",
      inputSchema: tailSchema,
    },
    async (args) => tailToolFactory(config, audit)(args),
  );

  server.registerTool(
    "read",
    {
      title: "Read a remote file",
      description:
        "Read a remote file via cat. Returns up to 5MB of UTF-8 text. For binary files use 'run' with scp instead.",
      inputSchema: readSchema,
    },
    async (args) => readToolFactory(config, audit)(args),
  );

  server.registerTool(
    "write",
    {
      title: "Write a remote file",
      description:
        "Write content to a remote file. Atomic (temp + mv). Optional chmod mode. Requires the server's permission profile to be 'full'.",
      inputSchema: writeSchema,
    },
    async (args) => writeToolFactory(config, audit)(args),
  );

  server.registerTool(
    "deploy",
    {
      title: "Run deploy recipe",
      description:
        "Run the saved 'deploy' recipe for a server (configured in ~/.claude-ops/config.yaml). Useful for one-command pulls + restarts. Requires profile 'full'.",
      inputSchema: deploySchema,
    },
    async (args) => deployToolFactory(config, audit)(args),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
}

main().catch((err) => {
  console.error("[claude-ops] fatal:", err);
  process.exit(1);
});
