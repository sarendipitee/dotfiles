#!/usr/bin/env bash

set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
wrapper="$repo_root/packages/process-compose/.local/bin/dotfiles-krouter"
proxy_wrapper="$repo_root/packages/process-compose/.local/bin/dotfiles-krouter-proxy"

test_home=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-krouter-test.XXXXXX")
trap 'rm -rf "$test_home"' EXIT

mkdir -p "$test_home/.local/bin" "$test_home/state" "$test_home/repo"
chmod 700 "$test_home"

cat >"$test_home/.local/bin/mise" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "exec" && "${2:-}" == "--" ]] || exit 64
shift 2
cmd="$1"
shift
case "$cmd" in
  npm)
    printf 'npm %s NODE_ENV=%s\n' "$*" "${NODE_ENV:-<unset>}" >>"$FAKE_LOG"
    if [[ "${1:-}" == "ci" ]]; then
      mkdir -p node_modules
    elif [[ "${1:-}" == "run" && "${2:-}" == "build:deploy" ]]; then
      mkdir -p .next/standalone
      cp custom-server.js .next/standalone/custom-server.js
    fi
    ;;
  node)
    printf 'node %s NODE_ENV=%s DATA_DIR=%s PORT=%s\n' "$*" "${NODE_ENV:-<unset>}" "${DATA_DIR:-}" "${PORT:-}" >>"$FAKE_LOG"
    ;;
  *)
    exit 65
    ;;
esac
EOF
chmod +x "$test_home/.local/bin/mise"

git -C "$test_home/repo" init -q -b main
git -C "$test_home/repo" config user.email "test@example.com"
git -C "$test_home/repo" config user.name "Test"
printf 'node_modules/\n.next/\n' >"$test_home/repo/.gitignore"
printf '{"name":"krouter-test"}\n' >"$test_home/repo/package.json"
printf '{"lockfileVersion":3,"v":1}\n' >"$test_home/repo/package-lock.json"
printf '// server\n' >"$test_home/repo/custom-server.js"
mkdir -p "$test_home/repo/src/mitm"
printf '// proxy\n' >"$test_home/repo/src/mitm/proxy.js"
git -C "$test_home/repo" add .
git -C "$test_home/repo" commit -q -m "main base"

git -C "$test_home/repo" checkout -q -b live
printf '// live server\n' >"$test_home/repo/custom-server.js"
git -C "$test_home/repo" add custom-server.js
git -C "$test_home/repo" commit -q -m "live commit 1"
git -C "$test_home/repo" checkout -q main

log_file="$test_home/calls.log"
run_wrapper() {
  : >"$log_file"
  HOME="$test_home" \
    XDG_STATE_HOME="$test_home/state" \
    KROUTER_DIR="$test_home/repo" \
    FAKE_LOG="$log_file" \
    NODE_ENV=production \
    "$wrapper"
}

# 1. Clean repo on main -> checks out live, runs npm ci + build:deploy without NODE_ENV=production, launches with NODE_ENV=production.
run_wrapper
[[ "$(git -C "$test_home/repo" symbolic-ref --short HEAD)" == "live" ]]
grep -Fxq 'npm ci NODE_ENV=<unset>' "$log_file"
grep -Fxq 'npm run build:deploy NODE_ENV=<unset>' "$log_file"
grep -Fq 'node --max-old-space-size=6144 ' "$log_file"
grep -Fq 'NODE_ENV=production' "$log_file"

# 2. Second launch on same clean live HEAD -> skips npm ci and build:deploy.
run_wrapper
! grep -Fq 'npm ' "$log_file"
grep -Fq 'node --max-old-space-size=6144 ' "$log_file"

# 3. Advancing live HEAD -> rebuilds without re-running npm ci.
printf '// live server v2\n' >"$test_home/repo/custom-server.js"
git -C "$test_home/repo" add custom-server.js
git -C "$test_home/repo" commit -q -m "live commit 2"
run_wrapper
! grep -Fq 'npm ci' "$log_file"
grep -Fxq 'npm run build:deploy NODE_ENV=<unset>' "$log_file"

# 4. Updating package-lock.json -> runs npm ci and rebuilds.
printf '{"lockfileVersion":3,"v":2}\n' >"$test_home/repo/package-lock.json"
git -C "$test_home/repo" add package-lock.json
git -C "$test_home/repo" commit -q -m "update lockfile"
run_wrapper
grep -Fxq 'npm ci NODE_ENV=<unset>' "$log_file"
grep -Fxq 'npm run build:deploy NODE_ENV=<unset>' "$log_file"

# 5. Dirty worktree on live -> rebuilds every launch.
printf '// dirty edit\n' >>"$test_home/repo/custom-server.js"
run_wrapper
grep -Fxq 'npm run build:deploy NODE_ENV=<unset>' "$log_file"
git -C "$test_home/repo" checkout -- custom-server.js

# 6. Proxy wrapper succeeds on live, fails closed on main.
: >"$log_file"
HOME="$test_home" XDG_STATE_HOME="$test_home/state" KROUTER_DIR="$test_home/repo" FAKE_LOG="$log_file" "$proxy_wrapper"
grep -Fq 'proxy.js' "$log_file"

git -C "$test_home/repo" checkout -q main
printf '// dirty on main\n' >>"$test_home/repo/custom-server.js"
if run_wrapper 2>/dev/null; then
  printf 'expected dirty main checkout to fail closed\n' >&2
  exit 1
fi
if HOME="$test_home" XDG_STATE_HOME="$test_home/state" KROUTER_DIR="$test_home/repo" FAKE_LOG="$log_file" "$proxy_wrapper" 2>/dev/null; then
  printf 'expected proxy wrapper on main to fail closed\n' >&2
  exit 1
fi

printf 'dotfiles-krouter tests passed\n'
