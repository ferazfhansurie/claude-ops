import type { ClaudeOpsConfig } from "../lib/config.js";

export const serversSchema = {} as const;

export function serversTool(config: ClaudeOpsConfig) {
  const entries = Object.values(config.servers).sort((a, b) => a.name.localeCompare(b.name));

  if (entries.length === 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: "No servers configured. Add hosts to ~/.ssh/config (any 'Host x' block is auto-discovered) or define them in ~/.claude-ops/config.yaml.",
        },
      ],
    };
  }

  const lines: string[] = [`${entries.length} server${entries.length === 1 ? "" : "s"}:`, ""];
  for (const s of entries) {
    const tag = s.inferred ? "(from ssh config)" : "(claude-ops)";
    const profile = `[${s.profile}]`;
    const desc = s.description ? `  ${s.description}` : "";
    lines.push(`  ● ${s.name}  ${profile}  ${tag}${desc}`);
    if (s.deploy) lines.push(`     deploy: ${s.deploy}`);
    if (s.logs && s.logs.length > 0) lines.push(`     logs:   ${s.logs.join(", ")}`);
  }

  lines.push("");
  lines.push(
    `Profiles: full = all actions; read-only = run/tail/read only; safe = allowlisted commands only.`,
  );
  lines.push(`Edit ~/.claude-ops/config.yaml to override per-server settings.`);

  return {
    content: [{ type: "text" as const, text: lines.join("\n") }],
  };
}
