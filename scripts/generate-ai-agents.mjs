#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SOT_DIR = path.join(ROOT, "packages/ai/agents");
const KILO_DIR = path.join(ROOT, "packages/ai/.config/kilo/agents");
const OPENCODE_DIR = path.join(ROOT, "packages/ai/.config/opencode/agents");
const CODEX_DIR = path.join(ROOT, "packages/ai/.codex/agents");
const CODEX_SKILLS_DIR = path.join(ROOT, "packages/ai/.codex/skills");
const CLAUDE_CODE_DIR = path.join(ROOT, "packages/ai/.claude/agents");
const OMP_DIR = path.join(ROOT, "packages/ai/.omp/agent/agents");
const AGY_DIR = path.join(ROOT, "packages/ai/.gemini/config/agents");
const DIRAC_GLOBAL_STATE_FILE = path.join(ROOT, "packages/ai/.dirac/settings", "globalState.json");

const TIER_MODELS = {
	cheap: {
		kilo: "openai/gpt-6-luna",
		// codex: "gpt-5.3-codex-spark",
		codex: "gpt-6-luna",
		claude: "haiku",
		omp: "omniroute/codex/gpt-6-luna",
		agy: "gemini-4-hydrogen-high",
		dirac: "~deepseek/deepseek-flash-latest",
	},
	"medium-cheap": {
		kilo: "openai/gpt-6-luna",
		//codex: "gpt-5.3-codex-spark",
		codex: "gpt-5.6-luna",
		claude: "sonnet",
		omp: "omniroute/codex/gpt-6-luna",
		agy: "gemini-4-hydrogen-high",
		dirac: "tencent/hy4-flash",
	},
	"medium-high": {
		kilo: "openai/gpt-6-terra",
		codex: "gpt-5.6-terra",
		claude: "opus",
		omp: "omniroute/codex/gpt-6.1-terra",
		agy: "gemini-4-hydrogen-high",
		dirac: "tencent/hy4",
	},
	frontier: {
		kilo: "openai/gpt-6.1-sol",
		codex: "gpt-6.1-sol",
		claude: "fable",
		omp: "omniroute/codex/gpt-6.1-sol",
		agy: "gemini-4-hydrogen-high",
		dirac: "~deepseek/deepseek-pro-latest",
	},
};

function parseYaml(yaml) {
	const lines = yaml.split("\n").filter((l) => {
		const t = l.trim();
		return t !== "" && !t.startsWith("#");
	});
	const root = {};
	const stack = [{ indent: -1, obj: root }];

	for (const line of lines) {
		const indent = line.length - line.trimStart().length;
		const trimmed = line.trim();
		while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
			stack.pop();
		}
		const colonIdx = trimmed.indexOf(":");
		if (colonIdx === -1) continue;
		let key = trimmed.slice(0, colonIdx).trim();
		const rest = trimmed.slice(colonIdx + 1).trim();
		if (key.startsWith('"') && key.endsWith('"')) {
			key = key.slice(1, -1);
		}
		const parent = stack[stack.length - 1].obj;
		if (rest === "") {
			parent[key] = {};
			stack.push({ indent, obj: parent[key] });
		} else {
			parent[key] =
				rest.startsWith('"') && rest.endsWith('"') ? rest.slice(1, -1) : rest;
		}
	}
	return root;
}

function needsYamlQuotes(key) {
	return !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(key);
}

function dumpYamlValue(val, indent) {
	const p = " ".repeat(indent);
	if (val === null || val === undefined) return "";

	if (typeof val === "object" && !Array.isArray(val)) {
		const lines = [];
		for (const [k, v] of Object.entries(val)) {
			if (v === null || v === undefined) continue;
			if (
				typeof v === "object" &&
				!Array.isArray(v) &&
				Object.keys(v).length === 0
			)
				continue;
			const safeKey = needsYamlQuotes(k) ? JSON.stringify(k) : k;
			if (typeof v === "object" && !Array.isArray(v)) {
				lines.push(`${p}${safeKey}:`);
				const child = dumpYamlValue(v, indent + 2);
				if (child) lines.push(child);
			} else if (Array.isArray(v)) {
				if (v.length > 0) {
					lines.push(`${p}${safeKey}:`);
					for (const item of v) {
						lines.push(`${p}  - ${JSON.stringify(item)}`);
					}
				}
			} else {
				lines.push(`${p}${safeKey}: ${JSON.stringify(v)}`);
			}
		}
		return lines.join("\n");
	}

	if (Array.isArray(val)) {
		return val.map((v) => `${p}- ${JSON.stringify(v)}`).join("\n");
	}

	return `${p}${JSON.stringify(val)}`;
}

function dumpYaml(obj, indent = 0) {
	return dumpYamlValue(obj, indent);
}

// Reads a double-quoted YAML scalar, folding multi-line continuations into a
// single space-separated value and stripping the surrounding quotes. The
// generic parseYaml parser only captures the first physical line of such
// scalars, so this is used where the full description value is required.
function yamlQuotedScalar(yamlPart, key) {
	const lines = yamlPart.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const isKeyLine = lines[i].match(new RegExp(`^${key}:\\s*`));
		if (!isKeyLine) continue;
		let first = lines[i].slice(isKeyLine[0].length).trim();
		if (first.startsWith('"')) first = first.slice(1);
		const parts = [first];
		for (let j = i + 1; j < lines.length; j++) {
			const line = lines[j];
			if (line.trim() === "" || line.startsWith("  ")) {
				const trimmed = line.trim();
				if (trimmed !== "") parts.push(trimmed);
				continue;
			}
			break;
		}
		let value = parts.join(" ");
		if (value.endsWith('"')) value = value.slice(0, -1);
		return value.trim();
	}
	return null;
}

function readSoT(sotPath) {
	const text = fs.readFileSync(sotPath, "utf-8");

	const promptLineIdx = text.search(/^prompt: \|/m);
	if (promptLineIdx === -1) throw new Error(`Missing prompt in ${sotPath}`);

	const yamlPart = text.slice(0, promptLineIdx).trimEnd();
	const promptRaw = text.slice(promptLineIdx);

	const promptLines = promptRaw.split("\n");
	promptLines.shift();
	while (
		promptLines.length > 0 &&
		promptLines[promptLines.length - 1].trim() === ""
	) {
		promptLines.pop();
	}
	const prompt = promptLines.map((l) => l.replace(/^  /, "")).join("\n");

	const frontmatter = parseYaml(yamlPart);

	if (!frontmatter.description)
		throw new Error(`Missing description in ${sotPath}`);
	if (!frontmatter.tier) throw new Error(`Missing tier in ${sotPath}`);
	if (!TIER_MODELS[frontmatter.tier])
		throw new Error(`Unknown tier "${frontmatter.tier}" in ${sotPath}`);

	return {
		name: path.basename(sotPath, ".yml"),
		path: sotPath,
		frontmatter,
		fullDescription: yamlQuotedScalar(yamlPart, "description"),
		prompt,
	};
}

function kiloModel(tier) {
	return TIER_MODELS[tier]?.kilo;
}
function codexModel(tier) {
	return TIER_MODELS[tier]?.codex;
}
function claudeModel(tier) {
	return TIER_MODELS[tier]?.claude;
}
function ompModel(tier) {
	return TIER_MODELS[tier]?.omp;
}

function diracModel(tier) {
	return TIER_MODELS[tier]?.dirac;
}

function claudeTools(permission) {
	if (!permission) return null;
	const tools = [];
	if (!permissionDenied(permission.read)) tools.push("Read");
	if (!permissionDenied(permission.glob)) tools.push("Glob");
	if (!permissionDenied(permission.grep)) tools.push("Grep");
	if (!permissionDenied(permission.edit)) tools.push("Edit");
	if (!permissionDenied(permission.bash)) tools.push("Bash");
	if (!permissionDenied(permission.webfetch)) tools.push("WebFetch");
	if (permission.websearch === "allow") tools.push("WebSearch");
	if (!permissionDenied(permission.task)) tools.push("Task");
	return tools.length > 0 ? tools : null;
}

function permissionDenied(permissionValue) {
	if (permissionValue === "deny") return true;
	if (permissionValue && typeof permissionValue === "object") {
		// A granular map is only fully denied if every entry denies. A
		// deny-by-default block with specific allow entries (e.g. bash locked
		// to a git allowlist) still needs the tool granted.
		const values = Object.values(permissionValue);
		return values.length > 0 && values.every((v) => v === "deny");
	}
	return false;
}

function codexSandbox(permission) {
	if (!permission) return null;
	return permission.edit === "deny" ? "read-only" : null;
}

function ompTools(permission) {
	if (!permission) return null;
	const tools = [];
	if (!permissionDenied(permission.read)) tools.push("read");
	if (!permissionDenied(permission.glob)) tools.push("glob");
	if (!permissionDenied(permission.grep)) tools.push("grep");
	if (!permissionDenied(permission.edit)) tools.push("edit");
	if (!permissionDenied(permission.bash)) tools.push("bash");
	if (permission.websearch === "allow") tools.push("web_search");
	if (!permissionDenied(permission.task)) tools.push("task");
	return tools.length > 0 ? tools : null;
}

function tomlMultilineLiteral(value) {
	if (value.includes("'''")) {
		throw new Error("prompt contains unsupported TOML literal delimiter");
	}
	return "'''\n" + value.replace(/\n$/, "") + "\n'''";
}

function relPath(absPath) {
	return absPath.startsWith(ROOT + "/")
		? absPath.slice(ROOT.length + 1)
		: absPath;
}

function kiloMarkdown(agent) {
	const { frontmatter, prompt } = agent;

	const parts = [];
	parts.push(`description: ${JSON.stringify(frontmatter.description)}`);
	parts.push(`mode: ${JSON.stringify(frontmatter.mode)}`);
	parts.push(`model: ${JSON.stringify(kiloModel(frontmatter.tier))}`);
	if (frontmatter.steps) parts.push(`steps: ${frontmatter.steps}`);

	if (
		frontmatter.permission &&
		Object.keys(frontmatter.permission).length > 0
	) {
		parts.push("permission:");
		parts.push(dumpYamlValue(frontmatter.permission, 2));
	}

	return `---\n${parts.join("\n")}\n---\n${prompt}`;
}

function claudeCodeMarkdown(agent) {
	const { name, frontmatter, prompt } = agent;

	const model = claudeModel(frontmatter.tier);
	const tools = claudeTools(frontmatter.permission);

	const fm = { name, description: frontmatter.description, model };
	if (tools) fm.tools = tools;

	return `---\n${dumpYaml(fm)}\n---\n${prompt}`;
}

function ompMarkdown(agent) {
	const { name, frontmatter, prompt } = agent;

	const parts = [];
	parts.push(`name: ${JSON.stringify(name)}`);
	parts.push(`description: ${JSON.stringify(frontmatter.description)}`);

	const tools = ompTools(frontmatter.permission);
	if (tools) parts.push(`tools: ${JSON.stringify(tools)}`);

	const model = ompModel(frontmatter.tier);
	if (model) parts.push(`model: ${JSON.stringify(model)}`);

	if (frontmatter.spawns)
		parts.push(`spawns: ${JSON.stringify(frontmatter.spawns)}`);
	if (frontmatter.thinkingLevel)
		parts.push(`thinking-level: ${JSON.stringify(frontmatter.thinkingLevel)}`);
	if (frontmatter.blocking) parts.push("blocking: true");

	return `---\n${parts.join("\n")}\n---\n${prompt}`;
}

function agyModel(tier) {
	return TIER_MODELS[tier]?.agy;
}

function agyTools(permission) {
	if (!permission) return null;
	const tools = [];
	if (
		!permissionDenied(permission.read) ||
		!permissionDenied(permission.glob) ||
		!permissionDenied(permission.grep)
	) {
		tools.push("read_file");
	}
	if (!permissionDenied(permission.edit)) {
		tools.push("edit_file", "write_file");
	}
	if (!permissionDenied(permission.bash)) {
		tools.push("run_command", "manage_task");
	}
	if (permission.websearch === "allow" || permission.webfetch === "allow") {
		tools.push("search_web");
	}
	if (!permissionDenied(permission.task)) {
		tools.push("invoke_subagent", "manage_subagents", "send_message");
	}
	return tools.length > 0 ? tools : null;
}

function agyMarkdown(agent) {
	const { name, frontmatter, fullDescription, prompt } = agent;

	const parts = [];
	parts.push(`name: ${JSON.stringify(name)}`);
	parts.push(`description: ${JSON.stringify(fullDescription)}`);
	if (frontmatter.mode === "subagent") parts.push("subagent: true");

	const model = agyModel(frontmatter.tier);
	if (model) parts.push(`model: ${JSON.stringify(model)}`);

	const tools = agyTools(frontmatter.permission);
	if (tools) {
		parts.push("tools:");
		for (const tool of tools) parts.push(`  - ${JSON.stringify(tool)}`);
	}

	return `---\n${parts.join("\n")}\n---\n${prompt}`;
}

function codexToml(agent) {
	const { name, frontmatter, prompt } = agent;

	const model = codexModel(frontmatter.tier);
	const sandbox = codexSandbox(frontmatter.permission);

	const lines = [
		`# Generated by scripts/generate-ai-agents.mjs from ${relPath(agent.path)}.`,
		"# Do not edit directly; update the source agent YAML instead.",
		`name = ${JSON.stringify(name)}`,
		`description = ${JSON.stringify(frontmatter.description)}`,
	];
	if (model) lines.push(`model = ${JSON.stringify(model)}`);
	if (sandbox) lines.push(`sandbox_mode = ${JSON.stringify(sandbox)}`);
	lines.push(`developer_instructions = ${tomlMultilineLiteral(prompt)}`);
	return lines.join("\n") + "\n";
}

function codexSkill(agent) {
	const { name, frontmatter } = agent;
	return [
		"---",
		`# Generated by scripts/generate-ai-agents.mjs from ${relPath(agent.path)}.`,
		"# Do not edit directly; update the source agent YAML instead.",
		`name: ${name}`,
		`description: ${JSON.stringify(frontmatter.description)}`,
		"---",
		`# ${name}`,
		agent.prompt.trim(),
		"",
	].join("\n");
}

// Dirac stores enabled subagent roles in globalState.json. Its validator only
// accepts name, single-line description, enabled, and modelSelection (no prompt
// or tool-permission fields).
function diracRoles(agents) {
	return agents.map((agent) => {
		const model = diracModel(agent.frontmatter.tier);
		if (!model)
			throw new Error(`Missing Dirac model for tier ${agent.frontmatter.tier}`);
		const description = (agent.fullDescription ?? agent.frontmatter.description)
			.replace(/\s+/g, " ")
			.trim();
		return {
			name: agent.name,
			description,
			enabled: true,
			modelSelection: { provider: "openrouter", modelId: model },
		};
	});
}

function generate(agents, check) {
	const outputs = {};
	outputs[DIRAC_GLOBAL_STATE_FILE] =
		JSON.stringify({ subagentRoles: diracRoles(agents) }, null, 2) + "\n";

	for (const agent of agents) {
		outputs[path.join(KILO_DIR, `${agent.name}.md`)] = kiloMarkdown(agent);
		outputs[path.join(OPENCODE_DIR, `${agent.name}.md`)] = kiloMarkdown(agent);
		outputs[path.join(CODEX_DIR, `${agent.name}.toml`)] = codexToml(agent);
		outputs[path.join(CLAUDE_CODE_DIR, `${agent.name}.md`)] =
			claudeCodeMarkdown(agent);
		outputs[path.join(OMP_DIR, `${agent.name}.md`)] = ompMarkdown(agent);
		outputs[path.join(AGY_DIR, `${agent.name}.md`)] = agyMarkdown(agent);
	}

	const changed = Object.entries(outputs).filter(([p, c]) => {
		let existing;
		try {
			existing = fs.readFileSync(p, "utf-8");
		} catch {
			return true;
		}
		return existing !== c;
	});

	if (check) {
		if (changed.length === 0) {
			console.log("Generated agents are up to date.");
			return true;
		}
		const changedPaths = changed.map(([p]) => relPath(p)).sort();
		console.error("Generated agents are stale:");
		for (const p of changedPaths) console.error(`  ${p}`);
		return false;
	}

	fs.mkdirSync(KILO_DIR, { recursive: true });
	fs.mkdirSync(OPENCODE_DIR, { recursive: true });
	fs.mkdirSync(CODEX_DIR, { recursive: true });
	fs.mkdirSync(CLAUDE_CODE_DIR, { recursive: true });
	fs.mkdirSync(OMP_DIR, { recursive: true });
	fs.mkdirSync(AGY_DIR, { recursive: true });
	fs.mkdirSync(path.dirname(DIRAC_GLOBAL_STATE_FILE), { recursive: true });
	for (const [filePath, content] of Object.entries(outputs)) {
		fs.writeFileSync(filePath, content, "utf-8");
	}

	const rootRel = ROOT + "/";
	console.log(
		`Generated ${agents.length} Kilo agents   in ${KILO_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} OpenCode agents in ${OPENCODE_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} Codex agents   in ${CODEX_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} Claude Code agents in ${CLAUDE_CODE_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} OMP agents      in ${OMP_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} AGY agents       in ${AGY_DIR.replace(rootRel, "")}`,
	);
	console.log(
		`Generated ${agents.length} Dirac roles   in ${relPath(DIRAC_GLOBAL_STATE_FILE)}`,
	);
	return true;
}

const args = process.argv.slice(2);
const checkIndex = args.indexOf("--check");
let check = false;
if (checkIndex !== -1) {
	check = true;
	args.splice(checkIndex, 1);
}
if (args.length > 0) {
	throw new Error(`unknown arguments: ${args.join(" ")}`);
}

const agentFiles = fs
	.readdirSync(SOT_DIR)
	.filter((f) => f.endsWith(".yml"))
	.sort()
	.map((f) => path.join(SOT_DIR, f));

const agents = agentFiles.map(readSoT);
process.exit(generate(agents, check) ? 0 : 1);
