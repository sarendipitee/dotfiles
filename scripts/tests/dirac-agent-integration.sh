#!/usr/bin/env bash

set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
generated_roles="$repo_root/packages/ai/.dirac/settings/globalState.json"

test_root=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-dirac-integration.XXXXXX")
trap 'rm -rf "$test_root"' EXIT
chmod 700 "$test_root"

export HOME="$test_root/home"
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_STATE_HOME="$HOME/.local/state"
mkdir -p "$HOME/.dirac/data"
printf '{"mode":"plan","custom":"kept"}\n' >"$HOME/.dirac/data/globalState.json"

repo_packages="$repo_root/packages"
packages_dir="$test_root/repo/packages"
mkdir -p "$packages_dir"
ln -s "$repo_packages/ai" "$packages_dir/ai"

# Load only the linking function; the rest of create-links.sh is the live linker.
awk '/^normalize_shared_skill_links\(\)/{emit=1} emit{print} emit && /^}$/{exit}' \
  "$repo_root/scripts/create-links.sh" >"$test_root/link-functions.sh"
source "$test_root/link-functions.sh"

normalize_shared_skill_links

[[ -L "$HOME/.dirac/skills" ]]
[[ "$(readlink -f "$HOME/.dirac/skills")" == "$repo_packages/ai/skills" ]]
[[ -L "$HOME/.agents/skills" ]]
[[ "$(readlink -f "$HOME/.agents/skills")" == "$repo_packages/ai/skills" ]]

python3 - "$HOME/.dirac/data/globalState.json" "$generated_roles" <<'PY'
import json, sys
current = json.load(open(sys.argv[1]))
generated = json.load(open(sys.argv[2]))
assert current["mode"] == "plan"
assert current["custom"] == "kept"
assert len(current["subagentRoles"]) == len(generated["subagentRoles"])
assert {role["name"] for role in current["subagentRoles"]} == {
    "advisor", "explorer", "implementer", "reviewer", "verifier"
}
assert all(role["enabled"] for role in current["subagentRoles"])
allowed_fields = {"name", "description", "enabled", "modelSelection"}
for role in current["subagentRoles"]:
    assert set(role.keys()) == allowed_fields, f"unexpected fields: {role.keys()}"
    assert "\n" not in role["description"] and "\r" not in role["description"]
    assert role["modelSelection"]["provider"] == "openrouter"
    assert role["modelSelection"]["modelId"]
PY

# Relinking is idempotent and preserves unrelated global state.
normalize_shared_skill_links
python3 - "$HOME/.dirac/data/globalState.json" <<'PY'
import json, sys
current = json.load(open(sys.argv[1]))
assert current["mode"] == "plan"
assert len(current["subagentRoles"]) == 5
PY

# A real directory at a skill link target fails closed.
rm "$HOME/.agents/skills"
mkdir -p "$HOME/.agents/skills"
if normalize_shared_skill_links 2>/dev/null; then
  printf 'expected non-symlink skill path to fail closed\n' >&2
  exit 1
fi

printf 'Dirac agent integration tests passed\n'
