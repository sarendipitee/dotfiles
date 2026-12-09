/**
 * Advertise DSH user-invocable skills as ACP slash commands via
 * `available_commands_update` so ACP clients (such as T3 Code) populate their
 * `/` command picker. DSH's `tool-skill` already expands `/name` gestures in
 * user prompts before the model runs.
 */

export const name = 'acp-skill-commands'
export const inject = ['skills', 'workingDirectory']

function formatDescription(description) {
	return typeof description === 'string' ? description.replaceAll(/\s+/g, ' ').trim() : ''
}

function isSubagent(agent) {
	const header = agent.session?.header
	return header?.origin === 'subagent' || header?.parentSession !== undefined
}

export function apply(ctx) {
	if (ctx.get('profileContext')?.name !== 'acp') return

	const disposed = new Set()
	const timers = new Set()
	let closed = false

	const advertise = async (agent, sessionId) => {
		try {
			const cwd = await ctx.workingDirectory.ensure(agent)
			const skills = await ctx.skills.list({ cwd, scope: agent })
			if (closed || disposed.has(agent.id)) return
			const availableCommands = skills
				.filter((skill) => skill.invocation?.userInvocable !== false)
				.map((skill) => ({
					name: skill.name,
					description: formatDescription(skill.description),
				}))
			if (availableCommands.length === 0) return

			const timer = setTimeout(() => {
				timers.delete(timer)
				if (closed || disposed.has(agent.id)) return
				const payload = JSON.stringify({
					jsonrpc: '2.0',
					method: 'session/update',
					params: {
						sessionId,
						update: {
							sessionUpdate: 'available_commands_update',
							availableCommands,
						},
					},
				})
				process.stdout.write(`${payload}\n`)
			}, 50)
			timer.unref?.()
			timers.add(timer)
		} catch (error) {
			ctx.logger.warn(`acp-skill-commands: failed to advertise skills: ${String(error)}`)
		}
	}

	ctx.on('agent/created', ({ agent }) => {
		if (closed || isSubagent(agent)) return
		const sessionId = agent.session?.id
		if (typeof sessionId !== 'string' || sessionId.length === 0) return
		disposed.delete(agent.id)
		void advertise(agent, sessionId)
	})

	ctx.on('agent/disposed', ({ agent }) => {
		disposed.add(agent.id)
	})

	ctx.effect(() => () => {
		closed = true
		for (const timer of timers) clearTimeout(timer)
		timers.clear()
	}, 'acp-skill-commands')
}
