# claude-ops

> DevOps for Claude Code. Run commands, tail logs, deploy services on any server you can SSH to. Works with Cloudflare tunnels, Tailscale, AWS, Hetzner, your laptop — anything ssh already does in your terminal.

[![npm](https://img.shields.io/npm/v/claude-ops.svg)](https://www.npmjs.com/package/claude-ops)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

You manage servers from your terminal. SSH in. Tail logs. Restart services. Deploy. Repeat. Every. Single. Day.

`claude-ops` is the same workflow, but Claude does the typing.

It's an MCP server that gives Claude Code six tools for talking to your servers — and it doesn't care how you reach them. If you can `ssh bisnesgpt` from your terminal, Claude can too. Cloudflare tunnels, Tailscale, bastion ProxyJump, custom ports, kerberos — whatever your `~/.ssh/config` already does. No reconfiguration.

Nothing leaves your machine. One SQLite-free local audit log. Six tools.

---

## Install

```bash
npm install -g claude-ops
```

Or run with `npx` (no global install):

```bash
npx claude-ops
```

---

## Add to Claude Code

```bash
claude mcp add claude-ops --scope user -- npx -y claude-ops
```

Restart your Claude Code session. The six tools are now available.

---

## How it works (the trick)

`claude-ops` doesn't reimplement SSH. It spawns the local `ssh` binary as a subprocess. Which means:

- It inherits **your full `~/.ssh/config`** — every `ProxyCommand`, `ProxyJump`, `IdentityFile`, port, alias.
- It works with **anything you've already gotten working in your terminal** — Cloudflare Tunnels (`cloudflared access ssh`), Tailscale, AWS Session Manager, regular VPS, your laptop.
- It uses **whatever auth you already trust** — keys, agent forwarding, kerberos, hardware tokens.
- Zero new config files for "the basics." Open the tool, your servers are already there.

---

## The 6 tools

| Tool      | What it does                                                              |
| --------- | ------------------------------------------------------------------------- |
| `servers` | List every server claude-ops can reach + its permission profile.           |
| `run`     | Execute a shell command on a server. Returns stdout, stderr, exit, time.  |
| `tail`    | Fetch last N lines from a log file or systemd journal.                    |
| `read`    | Read a remote file (up to 5MB).                                           |
| `write`   | Write a remote file. Atomic (temp + mv). Optional chmod.                  |
| `deploy`  | Run a saved deploy recipe for a server. One command, ship it.              |

---

## How it actually feels

You: `claude what's eating disk on bisnesgpt`

Claude calls `run` with `df -h && du -sh /var/log/*`, parses the output, replies with where the disk is going.

You: `tail nginx errors on prod`

Claude calls `tail` with `target: "journal:nginx"`, `lines: 200`, summarizes what it sees.

You: `deploy bisnesgpt`

Claude calls `deploy` with your saved recipe (`cd /apps && git pull && pm2 restart all`). One command.

---

## Permission profiles (this matters)

Every server has a permission profile. The default for any server discovered from `~/.ssh/config` is **`read-only`** — because giving an LLM unrestricted shell on prod by default is a bad idea.

| Profile     | `run` | `tail` | `read` | `write` | `deploy` |
| ----------- | :---: | :----: | :----: | :-----: | :------: |
| `full`      |   ✓   |   ✓    |   ✓    |    ✓    |    ✓     |
| `read-only` |   ✓   |   ✓    |   ✓    |    —    |    —     |
| `safe`      |  ⚠️   |   ✓    |   ✓    |    —    |    —     |

`safe` mode requires every `run` command to match an allowlist regex. Useful for prod boxes where Claude can investigate but only run pre-approved commands.

To change a profile, edit `~/.claude-ops/config.yaml` (auto-created on first run):

```yaml
servers:
  bisnesgpt:
    profile: full
    deploy: "cd /apps/bisnesgpt && git pull && pm2 restart bisnesgpt"
    logs:
      - /apps/bisnesgpt/logs/server.log
      - journal:bisnesgpt

  fathopes-prod:
    profile: safe
    allow:
      - "^ps "
      - "^docker ps"
      - "^df -h"
      - "^journalctl "
```

---

## Configuration

| Variable          | Default              | Notes                                        |
| ----------------- | -------------------- | -------------------------------------------- |
| `CLAUDE_OPS_HOME` | `~/.claude-ops`      | Directory for config + audit log.            |

Two files live in `CLAUDE_OPS_HOME`:

- `config.yaml` — per-server overrides (profile, deploy recipe, logs, allowlist)
- `audit.log` — JSON-line log of every action (timestamp, server, command, exit, duration)

The audit log lets you grep "what did Claude do on bisnesgpt last week" and get a real answer.

---

## Tool reference

### `servers`

List all configured servers and their profiles. No arguments.

### `run`

```ts
{
  server: string;            // matches Host in ~/.ssh/config
  command: string;           // shell command, up to 8000 chars
  cwd?: string;              // optional remote working directory
  timeout_seconds?: number;  // default 30, max 600
}
```

### `tail`

```ts
{
  server: string;
  target: string;            // file path OR 'journal:<unit>'
  lines?: number;            // default 100, max 2000
}
```

### `read`

```ts
{
  server: string;
  path: string;              // absolute remote path
}
```

### `write`

```ts
{
  server: string;
  path: string;
  content: string;           // up to 2MB
  mode?: string;             // optional chmod, e.g. '600'
}
```

Requires `profile: full`.

### `deploy`

```ts
{
  server: string;
  timeout_seconds?: number;  // default 300, max 1800
}
```

Runs the `deploy:` recipe configured for that server. Requires `profile: full`.

---

## Why I built this

I run a half-dozen servers across three companies. Bisnesgpt for the agency, FatHopes for the day job, a few client boxes. Every "go check the logs" was: switch tabs, find the right ssh command, type the same `journalctl -u thing -f` for the hundredth time.

Now I just say "tail the auth service on bisnesgpt" and Claude does it. Then asks if I want to fix the thing it found.

The tool is small on purpose. Six verbs, one config file, no daemon. SSH is already a stable interface — I just gave Claude the keyboard.

---

## Roadmap

- [ ] `port-forward` — let Claude open a local SSH tunnel to a remote service
- [ ] `scp` — proper binary file transfer
- [ ] Streaming `tail -f` mode (server-sent updates over MCP)
- [ ] `ps`, `disk`, `docker` as first-class tools (vs raw `run`)
- [ ] Cross-server `compare` (diff configs / state across two servers)

PRs welcome.

---

## License

MIT — see [LICENSE](LICENSE).

---

Built by [Adletic](https://adleticagency.com). Same family as [`claude-whatsapp-mcp`](https://github.com/ferazfhansurie/claude-whatsapp-mcp), [`claude-agents`](https://github.com/ferazfhansurie/claude-agents), and [AIOS](https://github.com/ferazfhansurie/aios).
