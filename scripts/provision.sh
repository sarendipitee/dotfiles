#!/usr/bin/env bash

set -Eeo pipefail

MISE_DATA_DIR="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}"
export PATH="$HOME/.local/bin:${MISE_DATA_DIR}/shims:/opt/homebrew/bin:/opt/homebrew/sbin:/home/linuxbrew/.linuxbrew/bin:/home/linuxbrew/.linuxbrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:$PATH}"

SCRIPT_DIR=$(realpath "$(dirname "${BASH_SOURCE[0]}")")
DOTFILES_DIR=$(realpath "${SCRIPT_DIR}/..")
MISE_CONFIG="${DOTFILES_DIR}/packages/mise/.config/mise/config.toml"

usage() {
	cat <<'EOF'
Usage: provision.sh

Bootstrap from an existing dotfiles clone with its local Mise config.
Fresh machines should use:
  curl -fsSL https://sarendipitee.github.io/dotfiles/bootstrap.sh | sh
EOF
}

case "${1:-}" in
	-h | --help)
		usage
		exit 0
		;;
	'') ;;
	*)
		usage >&2
		exit 2
		;;
esac

# The tracked Mise config attaches linking to post-repos and machine setup to
# the bootstrap task. Skip both so an existing clone's remotes are not reconciled,
# then run the equivalent steps explicitly. Keep these commands in sync with
# packages/mise/.config/mise/config.toml and scripts/tests/provision-smoke.sh.
DOTFILES_MISE_CONFIG_FILE="$MISE_CONFIG" \
	sh "$DOTFILES_DIR/bootstrap.sh" --skip repos,task

bash "$DOTFILES_DIR/scripts/create-links.sh" --backup-known-conflicts

bash "$DOTFILES_DIR/scripts/bootstrap-system.sh"
