#!/usr/bin/env bash

set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
test_root=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-skill-links.XXXXXX")
trap 'rm -rf "$test_root"' EXIT
chmod 700 "$test_root"

export HOME="$test_root/home"
mkdir -p "$HOME/.codex/skills"

repo_packages="$repo_root/packages"
packages_dir="$test_root/repo/packages"
mkdir -p "$packages_dir"
ln -s "$repo_packages/ai" "$packages_dir/ai"

# Load only the linking function; the rest of create-links.sh is the live linker.
awk '/^normalize_shared_skill_links\(\)/{emit=1} emit{print} emit && /^}$/{exit}' \
  "$repo_root/scripts/create-links.sh" >"$test_root/link-functions.sh"
source "$test_root/link-functions.sh"

normalize_shared_skill_links

for root in agents dsh; do
  [[ -L "$HOME/.${root}/skills" ]]
  [[ "$(readlink -f "$HOME/.${root}/skills")" == "$repo_packages/ai/skills" ]]
done

[[ -L "$HOME/.codex/skills/plan" ]]
[[ "$(readlink -f "$HOME/.codex/skills/plan")" == "$repo_packages/ai/skills/plan" ]]

# Relinking is idempotent.
normalize_shared_skill_links

# A real directory at a shared skill link target fails closed.
rm "$HOME/.agents/skills"
mkdir -p "$HOME/.agents/skills"
if normalize_shared_skill_links 2>/dev/null; then
  printf 'expected non-symlink skill path to fail closed\n' >&2
  exit 1
fi

printf 'Skill link integration tests passed\n'
