const SUPPRESSED_PREFIXES = [
	'save-token v2 loaded:',
	'[openrouter-providers] ',
]

const originalLog = console.log
console.log = (...args) => {
	const first = args[0]
	if (typeof first === 'string' && SUPPRESSED_PREFIXES.some((prefix) => first.startsWith(prefix))) {
		return
	}
	return originalLog.apply(console, args)
}
