#!/usr/bin/env bash

set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
test_home=$(mktemp -d "$HOME/.remote-control-test.XXXXXX")
trap 'rm -rf "$test_home"' EXIT

mkdir -p \
  "$test_home/.config/hindsight" \
  "$test_home/.config/mise" \
  "$test_home/.local/bin" \
  "$test_home/bin"
chmod 700 "$test_home" "$test_home/.config" "$test_home/.config/hindsight"
printf 'OMNIROUTER_API_KEY=test-key\n' >"$test_home/.config/hindsight/hindsight.env"
printf '[tools]\n"npm:@openai/codex" = "latest"\n' >"$test_home/.config/mise/config.toml"
chmod 600 "$test_home/.config/hindsight/hindsight.env"

cat >"$test_home/.local/bin/mise" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == which && "${2:-}" == codex ]]; then
  printf '%s\n' "$HOME/bin/codex"
  exit 0
fi
shift
shift
exec "$@"
EOF

cat >"$test_home/bin/codex" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

printf '%s\n' "$*" >>"$FAKE_CODEX_CALLS"

case "$*" in
  'app-server --remote-control --listen unix://')
    exit 0
    ;;
  *)
    exit 64
    ;;
esac
EOF

chmod +x \
  "$test_home/bin/codex" \
  "$test_home/.local/bin/mise"

calls_file="$test_home/calls"
: >"$calls_file"

set +e
HOME="$test_home" \
  XDG_CONFIG_HOME="$test_home/.config" \
  PATH="$test_home/bin:$PATH" \
  FAKE_CODEX_CALLS="$calls_file" \
  "$repo_root/packages/process-compose/.local/bin/dotfiles-codex-remote-control" --server \
  >"$test_home/stdout" 2>"$test_home/stderr"
status=$?
set -e

[[ "$status" -eq 0 ]] || {
  printf 'expected selected Codex app-server to exit 0, got %s\n' "$status" >&2
  exit 1
}

expected_calls=$'app-server --remote-control --listen unix://'
actual_calls=$(cat "$calls_file")
[[ "$actual_calls" == "$expected_calls" ]] || {
  printf 'unexpected Codex calls:\n%s\n' "$actual_calls" >&2
  printf 'wrapper stderr:\n' >&2
  cat "$test_home/stderr" >&2
  exit 1
}

[[ ! -s "$test_home/stderr" ]]

if [[ "$(uname -s)" == Linux ]]; then
  cat >"$test_home/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >>"$FAKE_SYSTEMCTL_CALLS"
case "$*" in
  '--user start dotfiles-codex-control.service') exit 0 ;;
  '--user is-active --quiet dotfiles-codex-control.service')
    touch "$FAKE_CONTROL_READY"
    exit 0
    ;;
  '--user is-failed --quiet dotfiles-codex-control.service') exit 1 ;;
  *) exit 65 ;;
esac
EOF
  chmod +x "$test_home/bin/systemctl"
  python3 - "$repo_root" "$test_home" <<'PY'
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

repo, fixture = map(Path, sys.argv[1:])
for termination in (signal.SIGTERM, signal.SIGKILL):
    calls = fixture / f'control-calls-{termination}'
    ready = fixture / f'control-ready-{termination}'
    environment = dict(os.environ, HOME=str(fixture),
        PATH=f'{fixture}/bin:' + os.environ['PATH'],
        FAKE_SYSTEMCTL_CALLS=str(calls), FAKE_CONTROL_READY=str(ready))
    child = subprocess.Popen([str(repo / 'packages/process-compose/.local/bin/dotfiles-codex-remote-control')],
        env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 5
        while not ready.exists() and time.monotonic() < deadline:
            assert child.poll() is None, 'native service observer exited before monitoring'
            time.sleep(0.02)
        assert ready.exists(), 'native service observer never began monitoring'
        child.send_signal(termination)
        child.wait(timeout=5)
        assert 'stop' not in calls.read_text(), 'observer termination stopped the shared server'
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=5)
print('PASS: observer SIGTERM/SIGKILL never stop the native Codex service')
PY

  cat >"$test_home/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state=$(cat "$FAKE_SYSTEMCTL_STATE")
case "$*" in
  '--user start dotfiles-codex-control.service') exit 0 ;;
  '--user is-active --quiet dotfiles-codex-control.service')
    if [[ "$state" == activating ]]; then
      printf 'inactive\n' >"$FAKE_SYSTEMCTL_STATE"
      exit 1
    fi
    exit 1
    ;;
  '--user is-failed --quiet dotfiles-codex-control.service')
    [[ "$state" == failed ]]
    ;;
  '--user show -p ActiveState --value dotfiles-codex-control.service')
    printf '%s\n' "$state"
    ;;
  *) exit 65 ;;
esac
EOF
  chmod +x "$test_home/bin/systemctl"
  printf 'activating\n' >"$test_home/state"
  HOME="$test_home" PATH="$test_home/bin:$PATH" FAKE_SYSTEMCTL_STATE="$test_home/state" \
    "$repo_root/packages/process-compose/.local/bin/dotfiles-codex-remote-control"
  [[ "$(cat "$test_home/state")" == inactive ]]
  printf 'failed\n' >"$test_home/state"
  set +e
  HOME="$test_home" PATH="$test_home/bin:$PATH" FAKE_SYSTEMCTL_STATE="$test_home/state" \
    "$repo_root/packages/process-compose/.local/bin/dotfiles-codex-remote-control"
  failed_status=$?
  set -e
  [[ "$failed_status" -eq 1 ]]
  echo "PASS: observer survives transient activating state and propagates failed state"
fi
