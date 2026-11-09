# Codex memory isolation on Linux

Process Compose's `codex-remote-control` entry starts and observes the independent
`dotfiles-codex-control.service`. Killing Process Compose under host memory
pressure therefore leaves the Codex server running; a newly started observer
reattaches to the existing service. Stopping the observer leaves the native
service running; use `systemctl --user stop dotfiles-codex-control.service` to
stop Codex itself. The service also starts independently at login when enabled.
macOS retains the existing foreground launcher.

The native service delegates the memory and PID controllers to
`dotfiles-codex-supervisor`. Its supervisor, shared app-server, and tool trees
occupy separate cgroups. Every 100 ms, newly spawned server children and their
existing descendants move into individual tool groups; subsequent descendants
inherit their tool's group, including shells and MCP servers.
Persistent launcher shims, their native app-server children, and internal backend
daemons (`codex-code-mode-host`, `codex-exec-server`) remain in the server group;
the native server must not become one aggregate "tool" containing all chats. The
supervisor recognizes that control chain through exact `app-server`/`--remote-control`
tokens and core daemon executable basenames. When a tool's leader process exits,
the supervisor immediately kills any leaked orphaned subprocesses via `cgroup.kill`
and reaps the tool cgroup.
Short-lived processes can exit before partitioning. This is per-tool process
isolation, not separate copies of the shared app-server for each chat.

Each tool has an 8 GiB hard RAM budget and 2 GiB swap ceiling.
The tools together have an 18 GiB hard RAM budget and an 8 GiB swap
ceiling. Soft throttling is disabled (`memory.high=max`): reclaim throttling
below the hard budget previously hung tools despite free host RAM. A tool
must be able to finish or reach its bounded OOM instead. A tool OOM kills
that tool tree; `OOMPolicy=continue` preserves the
server and other tools. Parent groups have `memory.oom.group=0` and contain
child groups, preventing oomd from selecting the entire server/tools aggregate.
The small supervisor and server groups use oomd's `avoid` preference, not an
exemption; the shared server has its own 6 GiB hard RAM budget,
1 GiB swap ceiling, and 512 MiB memory protection. Memory exhaustion inside the
app-server itself can still interrupt every chat. Linux's OOM protections stay
enabled. Docker containers belong to Docker's own cgroups and need their own
budgets.

Optional machine-local overrides belong in the untracked
`~/.config/process-compose/codex-memory.env`; values are integer bytes:

```text
DOTFILES_CODEX_WORKER_MEMORY_MAX=8589934592
DOTFILES_CODEX_WORKER_SWAP_MAX=2147483648
DOTFILES_CODEX_WORKERS_MEMORY_MAX=19327352832
DOTFILES_CODEX_WORKERS_SWAP_MAX=8589934592
```

Restart the native service after changing its budgets (this interrupts chats):

```sh
systemctl --user restart dotfiles-codex-control.service
journalctl --user -u dotfiles-codex-control.service
```

Validate on Linux with a live delegated service and a bounded 64 MiB worker OOM:

```sh
python3 scripts/tests/codex-memory-isolation.py
```

At startup, the supervisor checks Codex's existing managed-daemon registry and
adopts a running remote daemon when its owner, boot ID, kernel start ticks, and
command match. This also handles a replacement created by Codex's own updater,
without fighting it for the shared control socket. Otherwise it launches the
configured server normally. `--adopt PID` explicitly selects a running server
for a one-time migration. It validates the target command, moves the server and
current descendants without restarting them, and monitors its lifetime. Existing
memory charges stay in their original cgroups until those pages are freed.
After the adopted server exits, systemd starts a fresh managed server normally;
adoption must not remain in a persistent service override.
