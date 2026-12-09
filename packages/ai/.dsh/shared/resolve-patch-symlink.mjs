/**
 * Resolve symlinked profile `cordis.patch.yml` paths to their canonical target
 * so atomic writes from `dsh-config-editor` and `dsh-plugin-manager` update
 * the shared dotfiles file instead of replacing the profile symlink.
 */

import { realpathSync } from 'node:fs'

export const name = 'resolve-patch-symlink'
export const inject = ['profileContext']

export function apply(ctx) {
	const profile = ctx.get('profileContext')
	if (!profile || typeof profile.patchPath !== 'string') return

	const original = profile.patchPath
	let resolved = original
	try {
		resolved = realpathSync(original)
	} catch {
		return
	}
	if (resolved === original) return

	profile.patchPath = resolved

	ctx.effect(() => () => {
		if (profile.patchPath === resolved) {
			profile.patchPath = original
		}
	}, 'resolve-patch-symlink')
}
