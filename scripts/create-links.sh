#!/usr/bin/env bash

set -Eeo pipefail

backup_known_conflicts=false
if [ "${1:-}" = --backup-known-conflicts ]; then
	backup_known_conflicts=true
	shift
fi
[ "$#" -eq 0 ] || { printf 'Usage: create-links.sh [--backup-known-conflicts]\n' >&2; exit 2; }

script_dir=$(realpath "$(dirname "${BASH_SOURCE[0]}")")
packages_dir=$(realpath "${script_dir}/../packages")
dotfiles_dir=$(realpath "${script_dir}/..")

backup_conflicts() {
	local backup_dir target relative_target destination
	backup_dir="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles/backups/$(date +%Y%m%d-%H%M%S)"
	for target in "$HOME/.zshenv" "$HOME/.config/zsh/.zshrc"; do
		if [ -e "$target" ] && [ ! -L "$target" ]; then
			relative_target=${target#"$HOME"/}
			destination="${backup_dir}/${relative_target}"
			mkdir -p "${destination%/*}"
			mv "$target" "$destination"
			printf 'Backed up conflicting file: %s\n' "$destination"
		fi
	done
}

git_ignore_patterns() {
	local pkg_rel="$1" pkg_dir="$2" force="$3" tracked prefix
	tracked=$(mktemp)
	git -C "$dotfiles_dir" ls-files -- "$pkg_rel" > "$tracked" || { rm -f "$tracked"; return; }
	prefix="$pkg_rel/"
	(
		cd "$pkg_dir" || return 0
		find . -path ./.git -prune \
			-o -type d -exec printf 'd\t%s\n' {} + \
			-o -exec printf 'f\t%s\n' {} +
	) | awk -v tf="$tracked" -v prefix="$prefix" -v force="$force" '
		BEGIN {
			while ((getline line < tf) > 0) {
				if (line == "") continue
				sub("^" prefix, "", line)
				trackedfile[line] = 1
				d = line
				while (d ~ /\//) { sub(/\/[^\/]*$/, "", d); trackeddir[d] = 1 }
			}
			close(tf)
			nf = split(force, fl, "\n")
			for (i = 1; i <= nf; i++) if (fl[i] != "") forcep[fl[i]] = 1
		}
		function keeps(path,    k) {
			for (k in forcep) {
				if (path == k) return 1
				if (substr(path, 1, length(k) + 1) == k "/") return 1
				if (substr(k, 1, length(path) + 1) == path "/") return 1
			}
			return 0
		}
		{
			type = substr($0, 1, 1)
			path = substr($0, 3)
			sub(/^\.\//, "", path)
			if (path == "" || path == ".") next
			if (keeps(path)) next
			if (path in trackedfile) next
			if (path in trackeddir) next
			parent = path
			sub(/\/[^\/]*$/, "", parent)
			if (parent == path) parent = ""
			if (parent != "" && !(parent in trackeddir)) next
			esc = path
			gsub(/[.+*?()|\[\]{}^$]/, "\\\\&", esc)
			if (type == "d") print "^" esc "(/.*)?$"
			else print "^" esc "$"
		}
	'
	rm -f "$tracked"
}

generate_ai_agents() {
	local generator="${script_dir}/generate-ai-agents.mjs"
	local mise_bin="${MISE_INSTALL_PATH:-$HOME/.local/bin/mise}"
	[ -f "$generator" ] || return 0
	if command -v node >/dev/null 2>&1; then
		node "$generator"
	elif [ -x "$mise_bin" ]; then
		"$mise_bin" exec -- node "$generator"
	else
		printf 'Node.js is required to generate AI agent definitions (%s)\n' "$generator" >&2
		return 1
	fi
}

normalize_shared_skill_links() {
	local ai_skills_dir codex_skills_dir shared_root shared_target skill_source skill_name skill_target
	ai_skills_dir="${packages_dir}/ai/skills"
	codex_skills_dir="$HOME/.codex/skills"

	# Each agent runtime discovers user skills under its own home root. Keep
	# every shared root pointed at the canonical repository source; packages/ai
	# is intentionally excluded from normal Stow selection. This includes
	# ~/.dsh/skills, which dsh scans in every profile (including acp via T3 Code).
	for shared_root in "$HOME/.agents" "$HOME/.dsh"; do
		shared_target="$shared_root/skills"
		mkdir -p "$shared_root"
		if [ -e "$shared_target" ] && [ ! -L "$shared_target" ]; then
			printf 'Refusing to replace non-symlink: %s\n' "$shared_target" >&2
			return 1
		fi
		if [ -L "$shared_target" ] && [ "$(readlink "$shared_target")" != "$ai_skills_dir" ]; then
			rm "$shared_target"
		fi
		if [ ! -e "$shared_target" ]; then
			ln -s "$ai_skills_dir" "$shared_target"
		fi
	done

	# Codex discovers skills under ~/.codex/skills; link each canonical skill.
	[ -d "$codex_skills_dir" ] || return 0
	for skill_source in "$ai_skills_dir"/*; do
		[ -d "$skill_source" ] || continue
		skill_name=${skill_source##*/}
		skill_target="$codex_skills_dir/$skill_name"

		if [ -L "$skill_target" ] && [ "$(readlink "$skill_target")" = "$skill_source" ]; then
			continue
		fi
		if [ -e "$skill_target" ] || [ -L "$skill_target" ]; then
			if [ ! -d "$skill_target" ] || find "$skill_target" -type f ! -type l -print -quit | grep -q .; then
				printf 'Refusing to replace non-generated skill path: %s\n' "$skill_target" >&2
				return 1
			fi
			rm -rf "$skill_target"
		fi
		ln -s "$skill_source" "$skill_target"
	done
}

os=$(uname -s)
case "$os" in
	Darwin) excluded_platform_package=systemd ;;
	Linux) excluded_platform_package=launchd ;;
	*)
		printf 'Unsupported operating system: %s\n' "$os" >&2
		exit 1
		;;
esac

# Initialize git submodules (for antidote, etc.)
git -C "$dotfiles_dir" submodule update --init --recursive

packages=()
for package_dir in "$packages_dir"/*; do
	[ -d "$package_dir" ] || continue
	package=$(basename "$package_dir")
	case "$package" in flox | homebrew | "$excluded_platform_package") continue ;; esac
	packages+=("$package")
done

stow_args=(
	--verbose
	--dotfiles
	--ignore='\.gitignore$'
	--ignore='^agents'
	--no-folding
	--override='.+'
	--restow
	--dir "$packages_dir"
	--target "$HOME"
)

# Whitelist by git for the ai package: only symlink files tracked by git there,
# ignoring the generated runtime dirs (.claude, .codex, node_modules, ...).
# Generated agent definitions (from scripts/generate-ai-agents.mjs) live in
# gitignored dirs but must still be stowed, so force-include them.
# Other packages keep their own stow-local-ignore handling for intentionally
# untracked-but-stowed files.
ignore_args=()
if printf '%s\n' "${packages[@]}" | grep -qx ai; then
	generate_ai_agents
	ai_force_include=$'.claude/agents
.codex/agents
.config/kilo/agents
.config/opencode/agents
.omp/agent/agents
.gemini/config/agents'
	ignore_args+=(--ignore='\.codex/skills')
	while IFS= read -r pattern; do
		[ -n "$pattern" ] && ignore_args+=(--ignore="$pattern")
	done < <(git_ignore_patterns packages/ai "${packages_dir}/ai" "$ai_force_include")
fi

if ! stow --simulate "${stow_args[@]}" "${ignore_args[@]}" "${packages[@]}"; then
	if ! "$backup_known_conflicts"; then
		printf 'Stow preflight failed; no links changed. Resolve reported conflicts and retry.\n' >&2
		exit 1
	fi
	backup_conflicts
	if ! stow --simulate "${stow_args[@]}" "${ignore_args[@]}" "${packages[@]}"; then
		printf 'Stow preflight still fails after known-conflict backup. Resolve reported conflicts and retry.\n' >&2
		exit 1
	fi
fi

stow "${stow_args[@]}" "${ignore_args[@]}" "${packages[@]}"

normalize_shared_skill_links
