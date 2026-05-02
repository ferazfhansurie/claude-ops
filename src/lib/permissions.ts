import type { ServerConfig } from "./config.js";

export type Action = "run" | "tail" | "read" | "write" | "deploy";

export interface PermissionDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Decide whether an action is allowed against a server based on its profile.
 *
 * Profiles:
 *   - full       — every action allowed
 *   - read-only  — run / tail / read OK; write / deploy blocked
 *   - safe       — run blocked unless command matches an allowlist regex; tail/read OK; write/deploy blocked
 */
export function checkPermission(
  server: ServerConfig,
  action: Action,
  command?: string,
): PermissionDecision {
  const profile = server.profile;

  switch (profile) {
    case "full":
      return { allowed: true };

    case "read-only":
      if (action === "run" || action === "tail" || action === "read") {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Server '${server.name}' is read-only. '${action}' requires profile 'full'.`,
      };

    case "safe":
      if (action === "tail" || action === "read") {
        return { allowed: true };
      }
      if (action === "run") {
        const allow = server.allow ?? [];
        if (allow.length === 0) {
          return {
            allowed: false,
            reason: `Server '${server.name}' is in 'safe' profile but has no allowlist. Add 'allow:' patterns under this server in ~/.claude-ops/config.yaml or change profile.`,
          };
        }
        if (!command) {
          return {
            allowed: false,
            reason: `'safe' profile requires the command to be checked against the allowlist, but no command was provided.`,
          };
        }
        for (const pattern of allow) {
          try {
            if (new RegExp(pattern).test(command)) {
              return { allowed: true };
            }
          } catch {
            // ignore bad regex
          }
        }
        return {
          allowed: false,
          reason: `Command does not match any allowlist pattern for '${server.name}'. Patterns: ${allow.join(", ")}`,
        };
      }
      return {
        allowed: false,
        reason: `Server '${server.name}' is in 'safe' profile. '${action}' is blocked.`,
      };

    default: {
      const _exhaust: never = profile;
      void _exhaust;
      return { allowed: false, reason: `Unknown profile: ${profile}` };
    }
  }
}
