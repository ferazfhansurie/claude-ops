import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";

export type Profile = "full" | "read-only" | "safe";

export interface ServerConfig {
  /** Short name used in tool calls (matches `Host` in ~/.ssh/config). */
  name: string;
  /** Optional human description shown in `servers` listing. */
  description?: string;
  /** Permission profile. Defaults to "read-only" for safety. */
  profile: Profile;
  /** Saved deploy recipe — bash command run via `deploy` tool. */
  deploy?: string;
  /** Common log paths or systemd units the user uses. Surfaced as suggestions. */
  logs?: string[];
  /** Per-server allowlist regex (only used when profile = "safe"). */
  allow?: string[];
  /** True if this server was discovered from ~/.ssh/config and has no claude-ops entry. */
  inferred?: boolean;
}

export interface ClaudeOpsConfig {
  servers: Record<string, ServerConfig>;
  /** Default profile applied to inferred ssh-config servers. Defaults to "read-only". */
  defaultProfile: Profile;
  /** Path to the user's ~/.ssh/config (override for testing). */
  sshConfigPath: string;
  /** Where claude-ops stores its config + audit log. */
  homeDir: string;
}

const DEFAULT_CONFIG_DOC = `# claude-ops config
# This file is optional. Any host in ~/.ssh/config is auto-discovered as read-only.
# Add entries here only when you want to override the default permission profile,
# add a deploy recipe, or surface known log paths.
#
# defaultProfile: read-only         # (read-only | full | safe) for inferred ssh-config hosts

servers:
  # example:
  # bisnesgpt:
  #   description: "Main agency server"
  #   profile: full
  #   deploy: "cd /apps/bisnesgpt && git pull && pm2 restart bisnesgpt"
  #   logs:
  #     - /apps/bisnesgpt/logs/server.log
  #     - journal:bisnesgpt
`;

export function loadConfig(overrides: Partial<ClaudeOpsConfig> = {}): ClaudeOpsConfig {
  const homeDir =
    overrides.homeDir ?? process.env.CLAUDE_OPS_HOME ?? join(homedir(), ".claude-ops");
  const sshConfigPath = overrides.sshConfigPath ?? join(homedir(), ".ssh", "config");

  // Ensure config dir + sample config exist
  ensureConfigDir(homeDir);

  const userConfig = readUserConfig(join(homeDir, "config.yaml"));
  const inferred = readSshConfigHosts(sshConfigPath);

  const defaultProfile: Profile =
    overrides.defaultProfile ?? userConfig.defaultProfile ?? "read-only";

  const servers: Record<string, ServerConfig> = {};

  // Start with inferred hosts at default profile
  for (const host of inferred) {
    servers[host.name] = {
      name: host.name,
      description: host.description,
      profile: defaultProfile,
      inferred: true,
    };
  }

  // Overlay user-defined entries (override profile, add deploy/logs)
  for (const [name, entry] of Object.entries(userConfig.servers ?? {})) {
    servers[name] = {
      name,
      description: entry.description,
      profile: entry.profile ?? defaultProfile,
      deploy: entry.deploy,
      logs: entry.logs,
      allow: entry.allow,
      inferred: false,
    };
  }

  return {
    servers,
    defaultProfile,
    sshConfigPath,
    homeDir,
  };
}

function ensureConfigDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const cfgPath = join(dir, "config.yaml");
  if (!existsSync(cfgPath)) {
    writeFileSync(cfgPath, DEFAULT_CONFIG_DOC);
  }
}

interface RawUserConfig {
  defaultProfile?: Profile;
  servers?: Record<string, Partial<ServerConfig>>;
}

function readUserConfig(path: string): RawUserConfig {
  if (!existsSync(path)) return {};
  try {
    const text = readFileSync(path, "utf8");
    const parsed = parseYaml(text) as RawUserConfig | null;
    return parsed ?? {};
  } catch (err) {
    throw new Error(
      `Failed to parse ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

interface InferredHost {
  name: string;
  description?: string;
}

/**
 * Parse ~/.ssh/config and return the named Host entries.
 * Skips wildcards (*, ?, !) since they're patterns, not actual hosts.
 */
export function readSshConfigHosts(path: string): InferredHost[] {
  if (!existsSync(path)) return [];

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }

  const hosts: InferredHost[] = [];
  const lines = text.split(/\r?\n/);
  let currentHost: string | null = null;
  let currentHostName: string | undefined = undefined;

  const flush = () => {
    if (currentHost && !currentHost.match(/[*?!]/)) {
      hosts.push({
        name: currentHost,
        description: currentHostName ? `→ ${currentHostName}` : undefined,
      });
    }
    currentHost = null;
    currentHostName = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const [keyword, ...rest] = line.split(/\s+/);
    const value = rest.join(" ");

    if (keyword.toLowerCase() === "host") {
      flush();
      // Take the first token only (Host can list multiple names; we use the first)
      currentHost = value.split(/\s+/)[0];
    } else if (keyword.toLowerCase() === "hostname") {
      currentHostName = value;
    }
  }
  flush();

  return hosts;
}
