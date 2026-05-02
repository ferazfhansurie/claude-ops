import { spawn, type ChildProcess } from "node:child_process";

export interface SshRunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationMs: number;
  truncated: boolean;
}

export interface SshRunOptions {
  /** Max wall-clock duration in ms before we kill the process. Default 30s. */
  timeoutMs?: number;
  /** Max chars of combined stdout+stderr to capture. Default 200k. */
  maxOutputChars?: number;
  /** Working directory on the remote (cd into this before running). */
  cwd?: string;
  /** Extra ssh -o options (e.g. ['StrictHostKeyChecking=no']). */
  sshOptions?: string[];
}

/**
 * Run a shell command on a remote host via the local `ssh` binary.
 *
 * Why subprocess instead of an SSH library:
 *  - Inherits the user's full ~/.ssh/config (ProxyCommand, ProxyJump, IdentityFile, port, etc.)
 *  - Works with cloudflared, Tailscale, bastion hosts, kerberos — any auth the user has working in their terminal
 *  - No extra deps, no key management we have to get right
 *  - Just works on whatever the user already trusts
 */
export async function sshRun(
  host: string,
  command: string,
  options: SshRunOptions = {},
): Promise<SshRunResult> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxOutputChars = options.maxOutputChars ?? 200_000;

  const remoteCommand = options.cwd
    ? `cd ${shellEscape(options.cwd)} && ${command}`
    : command;

  const args: string[] = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    "-o",
    "ServerAliveInterval=15",
  ];

  for (const opt of options.sshOptions ?? []) {
    args.push("-o", opt);
  }

  args.push(host, remoteCommand);

  return runProcess("ssh", args, { timeoutMs, maxOutputChars });
}

/**
 * Stream a remote file or systemd unit. Returns an async iterator of chunks.
 * Caller is responsible for terminating when done.
 */
export function sshTail(
  host: string,
  target: string,
  options: { follow?: boolean; lines?: number } = {},
): {
  stream: ChildProcess;
  cleanup: () => void;
} {
  const lines = options.lines ?? 200;
  const follow = options.follow ?? false;

  let remoteCmd: string;
  if (target.startsWith("journal:")) {
    const unit = target.slice("journal:".length);
    remoteCmd = follow
      ? `journalctl -u ${shellEscape(unit)} -n ${lines} -f --no-pager`
      : `journalctl -u ${shellEscape(unit)} -n ${lines} --no-pager`;
  } else {
    remoteCmd = follow
      ? `tail -n ${lines} -F ${shellEscape(target)}`
      : `tail -n ${lines} ${shellEscape(target)}`;
  }

  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    "-o",
    "ServerAliveInterval=15",
    host,
    remoteCmd,
  ];

  const child = spawn("ssh", args, { stdio: ["ignore", "pipe", "pipe"] });

  return {
    stream: child,
    cleanup: () => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * Read a remote file via cat. Returns its contents.
 * For binary files, prefer scp instead — this assumes UTF-8 text.
 */
export async function sshRead(host: string, path: string): Promise<string> {
  const result = await sshRun(host, `cat ${shellEscape(path)}`, {
    maxOutputChars: 5_000_000, // 5MB ceiling for reads
    timeoutMs: 60_000,
  });

  if (result.exitCode !== 0) {
    throw new Error(
      `Failed to read ${path} on ${host} (exit ${result.exitCode}): ${result.stderr.trim() || "no error message"}`,
    );
  }

  return result.stdout;
}

/**
 * Write content to a remote file. Atomic via temp file + mv.
 */
export async function sshWrite(
  host: string,
  path: string,
  content: string,
  options: { mode?: string } = {},
): Promise<void> {
  // Use a random temp path to avoid clobbering parallel writes
  const tmpName = `claude-ops-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmp = `/tmp/${tmpName}`;

  // Heredoc-encode content. Use a delimiter that won't collide.
  const delim = `__CLAUDE_OPS_EOF_${Math.random().toString(36).slice(2, 12).toUpperCase()}__`;
  const script = [
    `cat > ${shellEscape(tmp)} <<'${delim}'`,
    content,
    delim,
    options.mode ? `chmod ${shellEscape(options.mode)} ${shellEscape(tmp)}` : "",
    `mv ${shellEscape(tmp)} ${shellEscape(path)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const result = await sshRun(host, script, {
    timeoutMs: 30_000,
    maxOutputChars: 50_000,
  });

  if (result.exitCode !== 0) {
    throw new Error(
      `Failed to write ${path} on ${host} (exit ${result.exitCode}): ${result.stderr.trim() || "no error message"}`,
    );
  }
}

/**
 * Quick reachability check — does the host respond to a trivial ssh command?
 */
export async function sshPing(host: string): Promise<boolean> {
  try {
    const result = await sshRun(host, "echo claude-ops-ok", {
      timeoutMs: 8_000,
      maxOutputChars: 1_000,
    });
    return result.exitCode === 0 && result.stdout.includes("claude-ops-ok");
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------------------

function runProcess(
  bin: string,
  args: string[],
  options: { timeoutMs: number; maxOutputChars: number },
): Promise<SshRunResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let truncated = false;

    const appendOut = (buf: Buffer) => {
      const remaining = options.maxOutputChars - stdout.length;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      stdout += buf.toString("utf8").slice(0, remaining);
      if (buf.length > remaining) truncated = true;
    };

    const appendErr = (buf: Buffer) => {
      const remaining = options.maxOutputChars - stderr.length;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      stderr += buf.toString("utf8").slice(0, remaining);
      if (buf.length > remaining) truncated = true;
    };

    child.stdout.on("data", appendOut);
    child.stderr.on("data", appendErr);

    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
        setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* ignore */
          }
        }, 2_000).unref();
      } catch {
        /* ignore */
      }
    }, options.timeoutMs);
    timer.unref();

    child.on("close", (exitCode, signal) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr,
        exitCode,
        signal,
        durationMs: Date.now() - start,
        truncated,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: stderr + `\n[claude-ops] spawn error: ${err.message}`,
        exitCode: 127,
        signal: null,
        durationMs: Date.now() - start,
        truncated,
      });
    });
  });
}

function shellEscape(value: string): string {
  // POSIX-safe single-quote escape: 'foo' → ''foo''. Inner ' becomes '\''.
  return `'${value.replace(/'/g, "'\\''")}'`;
}
