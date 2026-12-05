import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const libOnly = process.env.OMNIROUTE_CONNECT_SHIM_LIB_ONLY === "1";

function parsePositiveInt(raw, fallback) {
	if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
	const n = Number.parseInt(String(raw).trim(), 10);
	return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseNonNegativeInt(raw, fallback) {
	if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
	const n = Number.parseInt(String(raw).trim(), 10);
	return Number.isInteger(n) && n >= 0 ? n : fallback;
}

const packageDir = process.env.OMNIROUTE_PACKAGE_DIR;
if (!packageDir && !libOnly) {
	console.error("connect-shim: OMNIROUTE_PACKAGE_DIR is required");
	process.exit(1);
}

const dataDir = process.env.DATA_DIR
	? path.resolve(process.env.DATA_DIR)
	: path.join(os.homedir(), ".local", "state", "omniroute");
const proxyPort = parsePositiveInt(process.env.BRIDGE_PROXY_PORT, 20129);
const mitmPort = parsePositiveInt(process.env.MITM_LOCAL_PORT, 20130);
const omnirouteBaseUrls = (
	process.env.OMNIROUTE_BASE_URL || "http://127.0.0.1:20128"
)
	.split(",")
	.map((u) => u.trim().replace(/\/+$/, ""))
	.filter(Boolean);
if (omnirouteBaseUrls.length === 0) {
	omnirouteBaseUrls.push("http://127.0.0.1:20128");
}
const omnirouteBaseUrl = omnirouteBaseUrls[0];
const connectTimeoutMs = parsePositiveInt(
	process.env.OMNIROUTE_CONNECT_TIMEOUT_MS,
	4000
);
const upstreamTimeoutMs = parseNonNegativeInt(
	process.env.OMNIROUTE_UPSTREAM_TIMEOUT_MS,
	0
);
const routerApiKey = process.env.ROUTER_API_KEY || "sk-omniroute-bridge-local";
const idleTimeoutMs = parsePositiveInt(
	process.env.BRIDGE_IDLE_TIMEOUT_MS,
	600000
);
const mitmIdleTimeoutMs = parsePositiveInt(
	process.env.MITM_IDLE_TIMEOUT_MS,
	Math.max(idleTimeoutMs, 600000)
);
const sseKeepaliveIntervalMs = parseNonNegativeInt(
	process.env.BRIDGE_SSE_KEEPALIVE_MS,
	15000
);
const earlyKeepaliveMs = parseNonNegativeInt(
	process.env.BRIDGE_EARLY_KEEPALIVE_MS,
	15000
);

const bypassShim = packageDir
	? require(path.join(packageDir, "src", "mitm", "_internal", "bypass.cjs"))
	: null;

const baselineHosts = [
	"daily-cloudcode-pa.googleapis.com",
	"cloudcode-pa.googleapis.com",
	"daily-cloudcode-pa.sandbox.googleapis.com",
	"autopush-cloudcode-pa.sandbox.googleapis.com",
];

let cachedTargetHosts = { mtimeMs: -1, hosts: new Set(baselineHosts) };
function loadTargetHosts() {
	const targetsFile = path.join(dataDir, "mitm", "targets.json");
	try {
		if (!fs.existsSync(targetsFile)) {
			cachedTargetHosts = { mtimeMs: -1, hosts: new Set(baselineHosts) };
			return cachedTargetHosts.hosts;
		}
		const stat = fs.statSync(targetsFile);
		if (stat.mtimeMs === cachedTargetHosts.mtimeMs) {
			return cachedTargetHosts.hosts;
		}
		const hosts = new Set(baselineHosts);
		const parsed = JSON.parse(fs.readFileSync(targetsFile, "utf8"));
		if (parsed && Array.isArray(parsed.targets)) {
			for (const target of parsed.targets) {
				if (!target || !Array.isArray(target.hosts)) continue;
				for (const host of target.hosts) {
					if (typeof host === "string" && host.trim()) {
						hosts.add(host.trim().toLowerCase());
					}
				}
			}
		}
		cachedTargetHosts = { mtimeMs: stat.mtimeMs, hosts };
		return hosts;
	} catch (err) {
		console.error(`[bridge] failed to read targets.json: ${err.message}`);
		return cachedTargetHosts.hosts;
	}
}

let cachedBypassPatterns = { mtimeMs: -1, patterns: [] };
function loadBypassPatterns() {
	const bypassFile = path.join(dataDir, "mitm", "bypass.json");
	try {
		if (!fs.existsSync(bypassFile)) {
			cachedBypassPatterns = { mtimeMs: -1, patterns: [] };
			return cachedBypassPatterns.patterns;
		}
		const stat = fs.statSync(bypassFile);
		if (stat.mtimeMs === cachedBypassPatterns.mtimeMs) {
			return cachedBypassPatterns.patterns;
		}
		const patterns = bypassShim
			? bypassShim.parseBypassJson(fs.readFileSync(bypassFile, "utf8"))
			: [];
		cachedBypassPatterns = { mtimeMs: stat.mtimeMs, patterns };
		return patterns;
	} catch (err) {
		console.error(`[bridge] failed to read bypass.json: ${err.message}`);
		return cachedBypassPatterns.patterns;
	}
}

function parseAuthority(authority) {
	const raw = String(authority || "").trim();
	if (!raw) return { host: "", port: 0 };
	if (raw.startsWith("[")) {
		const end = raw.indexOf("]");
		if (end === -1) return { host: "", port: 0 };
		const host = raw.slice(1, end).toLowerCase();
		if (!host) return { host: "", port: 0 };
		const rest = raw.slice(end + 1);
		if (!rest) return { host, port: 443 };
		if (!rest.startsWith(":")) return { host: "", port: 0 };
		const portStr = rest.slice(1);
		if (!/^\d+$/.test(portStr)) return { host: "", port: 0 };
		const port = Number.parseInt(portStr, 10);
		return port > 0 && port <= 65535 ? { host, port } : { host: "", port: 0 };
	}
	const idx = raw.lastIndexOf(":");
	if (idx === -1) return { host: raw.toLowerCase(), port: 443 };
	const host = raw.slice(0, idx).toLowerCase();
	if (!host) return { host: "", port: 0 };
	const portStr = raw.slice(idx + 1);
	if (!/^\d+$/.test(portStr)) return { host: "", port: 0 };
	const port = Number.parseInt(portStr, 10);
	return port > 0 && port <= 65535 ? { host, port } : { host: "", port: 0 };
}

const SCHEMA_DROP_KEYS = new Set([
	"$schema",
	"$id",
	"$anchor",
	"$dynamicRef",
	"$dynamicAnchor",
	"$vocabulary",
	"$defs",
	"definitions",
	"$ref",
	"$comment",
	"additionalProperties",
	"propertyNames",
	"patternProperties",
	"unevaluatedProperties",
	"unevaluatedItems",
	"title",
]);

function resolveLocalRef(ref, rootSchema) {
	if (typeof ref !== "string") return null;
	if (ref === "#") return rootSchema && typeof rootSchema === "object" ? rootSchema : null;
	if (!ref.startsWith("#/")) return null;
	const parts = ref
		.slice(2)
		.split("/")
		.filter(Boolean)
		.map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
	let cur = rootSchema;
	for (const seg of parts) {
		if (!cur || typeof cur !== "object" || !Object.hasOwn(cur, seg)) return null;
		cur = cur[seg];
	}
	return cur && typeof cur === "object" ? cur : null;
}

function normalizeSchema(schema, rootSchema = schema, seenRefs = new Set()) {
	if (!schema || typeof schema !== "object") return schema;
	if (Array.isArray(schema)) {
		return schema.map((item) => normalizeSchema(item, rootSchema, seenRefs));
	}

	if (typeof schema.$ref === "string") {
		const target = resolveLocalRef(schema.$ref, rootSchema);
		if (target) {
			if (!seenRefs.has(schema.$ref)) {
				const nextSeen = new Set(seenRefs);
				nextSeen.add(schema.$ref);
				const { $ref: _dropRef, ...siblings } = schema;
				return normalizeSchema({ ...target, ...siblings }, rootSchema, nextSeen);
			}
			// Cyclic $ref: emit a shallow typed placeholder so Gemini/OpenAI schemas stay valid.
			const cyclicType =
				typeof target.type === "string"
					? target.type.toLowerCase()
					: target.properties
						? "object"
						: target.items
							? "array"
							: "object";
			if (cyclicType === "object") return { type: "object", properties: {} };
			if (cyclicType === "array") return { type: "array", items: { type: "string" } };
			return { type: cyclicType };
		}
	}

	const out = {};
	const promotedRequired = [];
	for (const [key, val] of Object.entries(schema)) {
		if (
			SCHEMA_DROP_KEYS.has(key) ||
			key === "enumDescriptions" ||
			key.startsWith("x-") ||
			key.startsWith("~")
		) {
			continue;
		}
		if (key === "const") {
			if (!("enum" in schema) && !("enum" in out)) {
				out.enum = [val];
			}
			if (
				!("type" in schema) &&
				!("type" in out) &&
				(typeof val === "string" || typeof val === "number" || typeof val === "boolean")
			) {
				out.type = typeof val;
			}
			continue;
		}
		if (key === "required" && typeof val === "boolean") {
			continue;
		}
		if (key === "type") {
			if (typeof val === "string") {
				const lowerType = val.trim().toLowerCase();
				if (lowerType && lowerType !== "type_unspecified") {
					out[key] = lowerType;
				}
			} else if (Array.isArray(val)) {
				const filtered = val
					.map((v) => (typeof v === "string" ? v.trim().toLowerCase() : v))
					.filter((v) => v !== "" && v !== "type_unspecified");
				if (filtered.length > 0) {
					out[key] = filtered;
				}
			} else {
				out[key] = val;
			}
		} else if (key === "properties" && val && typeof val === "object" && !Array.isArray(val)) {
			const props = {};
			for (const [pk, pv] of Object.entries(val)) {
				const resolvedPv =
					pv && typeof pv === "object" && !Array.isArray(pv) && typeof pv.$ref === "string"
						? resolveLocalRef(pv.$ref, rootSchema)
						: null;
				if (
					pv &&
					typeof pv === "object" &&
					!Array.isArray(pv) &&
					(pv.required === true || (pv.required === undefined && resolvedPv?.required === true))
				) {
					promotedRequired.push(pk);
				}
				Object.defineProperty(props, pk, {
					value: normalizeSchema(pv, rootSchema, seenRefs),
					enumerable: true,
					configurable: true,
					writable: true,
				});
			}
			out[key] = props;
		} else if (
			key === "items" ||
			key === "not" ||
			key === "if" ||
			key === "then" ||
			key === "else"
		) {
			const normVal = normalizeSchema(val, rootSchema, seenRefs);
			if (key === "items" && Array.isArray(normVal)) {
				out[key] =
					normVal.length === 1
						? normVal[0]
						: normVal.length > 1
							? { anyOf: normVal }
							: { type: "string" };
			} else {
				out[key] = normVal;
			}
		} else if (
			(key === "anyOf" ||
				key === "oneOf" ||
				key === "allOf" ||
				key === "prefixItems") &&
			Array.isArray(val)
		) {
			out[key] = val.map((item) => normalizeSchema(item, rootSchema, seenRefs));
		} else {
			out[key] = val;
		}
	}
	if (promotedRequired.length > 0) {
		const baseReq = Array.isArray(out.required) ? out.required : [];
		out.required = [...baseReq, ...promotedRequired];
	}
	if (Array.isArray(out.required)) {
		const deduped = Array.from(
			new Set(out.required.filter((f) => typeof f === "string" && f.length > 0))
		);
		if (
			out.properties &&
			typeof out.properties === "object" &&
			!Array.isArray(out.properties) &&
			!out.allOf &&
			!out.anyOf &&
			!out.oneOf
		) {
			const valid = deduped.filter((f) => Object.hasOwn(out.properties, f));
			if (valid.length > 0) out.required = valid;
			else delete out.required;
		} else if (
			out.type === "object" &&
			(!out.properties || typeof out.properties !== "object" || Array.isArray(out.properties)) &&
			!out.allOf &&
			!out.anyOf &&
			!out.oneOf
		) {
			delete out.required;
		} else if (deduped.length > 0) {
			out.required = deduped;
		} else {
			delete out.required;
		}
	}
	if (
		!out.type &&
		!out.anyOf &&
		!out.oneOf &&
		!out.allOf &&
		out.properties &&
		typeof out.properties === "object" &&
		!Array.isArray(out.properties)
	) {
		out.type = "object";
	}
	if (
		(out.type === "array" || (Array.isArray(out.type) && out.type.includes("array"))) &&
		(!out.items || typeof out.items !== "object")
	) {
		out.items = { type: "string" };
	}
	return out;
}

function normalizeToolParameters(fn) {
	const raw =
		fn?.parameters ?? fn?.parametersJsonSchema ?? fn?.parameters_json_schema ?? fn?.input_schema;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { type: "object", properties: {} };
	}
	const cleaned = normalizeSchema(raw);
	if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) {
		return { type: "object", properties: {} };
	}
	if (!cleaned.type && !cleaned.anyOf && !cleaned.oneOf && !cleaned.allOf) {
		cleaned.type = "object";
	}
	if (
		cleaned.type === "object" &&
		(!cleaned.properties || typeof cleaned.properties !== "object" || Array.isArray(cleaned.properties))
	) {
		cleaned.properties = {};
		if (Array.isArray(cleaned.required) && !cleaned.allOf && !cleaned.anyOf && !cleaned.oneOf) {
			delete cleaned.required;
		}
	}
	return cleaned;
}

function stripDataUrlPrefix(data) {
	if (typeof data !== "string") return "";
	return data.replace(/^data:[^,]*;base64,/i, "");
}

function extractDataUrlMime(data) {
	if (typeof data !== "string") return "";
	const m = data.match(/^data:([^;,]+)(?:;[^,]*)?;base64,/i);
	return m ? m[1].trim() : "";
}

function firstNonEmptyString(...candidates) {
	for (const c of candidates) {
		if (typeof c === "string" && c.trim()) return c.trim();
	}
	return "";
}

function geminiMediaPartToOpenAIParts(part) {
	if (!part || typeof part !== "object") return [];
	const parts = [];

	const inlineData = part.inlineData ?? part.inline_data;
	if (inlineData && typeof inlineData === "object") {
		const rawData = typeof inlineData.data === "string" ? inlineData.data : "";
		const mimeType = firstNonEmptyString(
			inlineData.mimeType,
			inlineData.mime_type,
			extractDataUrlMime(rawData)
		);
		const lowerMime = mimeType.toLowerCase();
		if (rawData) {
			const effectiveMime = mimeType || "application/octet-stream";
			const cleanB64 = stripDataUrlPrefix(rawData).replace(/\s+/g, "");
			const dataUrl = `data:${effectiveMime};base64,${cleanB64}`;
			const displayName = inlineData.displayName ?? inlineData.display_name;
			if (lowerMime.startsWith("image/")) {
				parts.push({ type: "image_url", image_url: { url: dataUrl } });
			} else if (lowerMime.startsWith("audio/")) {
				parts.push({ type: "audio_url", audio_url: { url: dataUrl } });
			} else {
				parts.push({
					type: "file",
					file: {
						...(typeof displayName === "string" && displayName
							? { filename: displayName }
							: {}),
						file_data: dataUrl,
					},
				});
			}
		}
	}

	const fileData = part.fileData ?? part.file_data;
	if (fileData && typeof fileData === "object") {
		const fileUri = fileData.fileUri ?? fileData.file_uri;
		const mimeType = firstNonEmptyString(
			fileData.mimeType,
			fileData.mime_type,
			typeof fileUri === "string" && fileUri.startsWith("data:") ? extractDataUrlMime(fileUri) : ""
		);
		const lowerMime = mimeType.toLowerCase();
		const displayName = fileData.displayName ?? fileData.display_name;
		if (typeof fileUri === "string" && fileUri) {
			if (lowerMime.startsWith("image/")) {
				parts.push({ type: "image_url", image_url: { url: fileUri } });
			} else if (lowerMime.startsWith("audio/") && fileUri.startsWith("data:")) {
				parts.push({ type: "audio_url", audio_url: { url: fileUri } });
			} else if (fileUri.startsWith("data:")) {
				parts.push({
					type: "file",
					file: {
						...(typeof displayName === "string" && displayName
							? { filename: displayName }
							: {}),
						file_data: fileUri,
					},
				});
			} else {
				parts.push({
					type: "file",
					file: {
						...(typeof displayName === "string" && displayName
							? { filename: displayName }
							: {}),
						file_url: fileUri,
						url: fileUri,
					},
				});
			}
		}
	}

	return parts;
}

function convertToolChoice(toolConfig) {
	const cfg =
		toolConfig?.functionCallingConfig ?? toolConfig?.function_calling_config;
	if (!cfg || typeof cfg !== "object") return undefined;
	const mode = typeof cfg.mode === "string" ? cfg.mode.toUpperCase() : "";
	const allowed = cfg.allowedFunctionNames ?? cfg.allowed_function_names;
	if (mode === "NONE") return "none";
	if (mode === "ANY") {
		if (
			Array.isArray(allowed) &&
			allowed.length === 1 &&
			typeof allowed[0] === "string" &&
			allowed[0].trim()
		) {
			return { type: "function", function: { name: allowed[0].trim() } };
		}
		return "required";
	}
	if (mode === "AUTO" || mode === "VALIDATED") return "auto";
	return undefined;
}

function extractInstructionText(instruction) {
	if (typeof instruction === "string") return instruction;
	if (Array.isArray(instruction)) {
		return instruction
			.map((p) => (typeof p === "string" ? p : !p?.thought && typeof p?.text === "string" ? p.text : ""))
			.filter(Boolean)
			.join("\n");
	}
	if (instruction && Array.isArray(instruction.parts)) {
		return instruction.parts
			.filter((p) => !p?.thought)
			.map((p) => p?.text || "")
			.join("");
	}
	if (instruction && typeof instruction.text === "string") {
		return instruction.text;
	}
	return "";
}

function createToolCallIdPairing() {
	const openCalls = new Map();
	let roundEnded = false;
	let seq = 0;

	return {
		beginContent(content) {
			const madeCalls =
				Array.isArray(content?.parts) &&
				content.parts.some((p) => Boolean(p?.functionCall ?? p?.function_call));
			if (madeCalls && roundEnded) openCalls.clear();
			if (madeCalls) roundEnded = false;
			else if (String(content?.role || "").toLowerCase() !== "model") roundEnded = true;
		},
		callId(fnCall) {
			const name = fnCall?.name || "tool";
			const generated = !(typeof fnCall?.id === "string" && fnCall.id);
			const id = generated ? `call_${++seq}_${name}` : fnCall.id;
			const open = openCalls.get(name) ?? [];
			open.push({ id, generated });
			openCalls.set(name, open);
			return id;
		},
		responseId(fnResp) {
			const name = fnResp?.name || "tool";
			const open = openCalls.get(name) ?? [];
			if (typeof fnResp?.id === "string" && fnResp.id) {
				const idx = open.findIndex((c) => c.id === fnResp.id);
				if (idx !== -1) open.splice(idx, 1);
				return fnResp.id;
			}
			const genIdx = open.findIndex((c) => c.generated);
			if (genIdx !== -1) return open.splice(genIdx, 1)[0].id;
			if (open.length > 0) return open.shift().id;
			return `call_orphan_${++seq}_${name}`;
		},
	};
}

function convertCloudcodeToOpenAI(body) {
	const inner = body.request && typeof body.request === "object" ? body.request : body;
	const openai = {
		model: body.model || inner.model,
		messages: [],
		stream: true,
	};

	const cfg = inner.generationConfig ?? inner.generation_config ?? {};
	const maxOut = cfg.maxOutputTokens ?? cfg.max_output_tokens;
	if (typeof maxOut === "number" && Number.isFinite(maxOut) && maxOut > 0) {
		openai.max_tokens = maxOut;
	}
	if (typeof cfg.temperature === "number" && Number.isFinite(cfg.temperature)) {
		openai.temperature = cfg.temperature;
	}
	const topP = cfg.topP ?? cfg.top_p;
	if (typeof topP === "number" && Number.isFinite(topP)) openai.top_p = topP;
	const topK = cfg.topK ?? cfg.top_k;
	if (typeof topK === "number" && Number.isFinite(topK)) openai.top_k = topK;
	const stopSeqs = cfg.stopSequences ?? cfg.stop_sequences;
	if (Array.isArray(stopSeqs) && stopSeqs.length > 0) openai.stop = stopSeqs;
	else if (typeof stopSeqs === "string" && stopSeqs) openai.stop = [stopSeqs];
	const presencePenalty = cfg.presencePenalty ?? cfg.presence_penalty;
	if (typeof presencePenalty === "number" && Number.isFinite(presencePenalty)) {
		openai.presence_penalty = presencePenalty;
	}
	const frequencyPenalty = cfg.frequencyPenalty ?? cfg.frequency_penalty;
	if (typeof frequencyPenalty === "number" && Number.isFinite(frequencyPenalty)) {
		openai.frequency_penalty = frequencyPenalty;
	}
	if (typeof cfg.seed === "number" && Number.isFinite(cfg.seed)) openai.seed = cfg.seed;

	const responseMime = cfg.responseMimeType ?? cfg.response_mime_type;
	const responseSchema = cfg.responseSchema ?? cfg.response_schema;
	if (responseMime === "application/json") {
		if (responseSchema && typeof responseSchema === "object" && !Array.isArray(responseSchema)) {
			openai.response_format = {
				type: "json_schema",
				json_schema: {
					name: "response",
					schema: normalizeSchema(responseSchema),
				},
			};
		} else {
			openai.response_format = { type: "json_object" };
		}
	} else if (responseMime === "text/plain") {
		openai.response_format = { type: "text" };
	}

	const normalizeEffortTier = (val) => {
		let lower = val.trim().toLowerCase();
		if (lower.startsWith("thinking_level_")) {
			lower = lower.slice("thinking_level_".length);
		}
		if (!lower || lower === "unspecified") return "";
		if (lower === "extra") return "xhigh";
		if (lower === "minimal") return "low";
		if (lower === "off") return "none";
		return lower;
	};
	const thinkingCfg = cfg.thinkingConfig ?? cfg.thinking_config;
	const overrideEffort =
		typeof body.reasoningEffortOverride === "string"
			? normalizeEffortTier(body.reasoningEffortOverride)
			: "";
	if (overrideEffort) {
		openai.reasoning_effort = overrideEffort;
	} else if (thinkingCfg && typeof thinkingCfg === "object") {
		const rawLevel = thinkingCfg.thinkingLevel ?? thinkingCfg.thinking_level;
		const level = typeof rawLevel === "string" ? normalizeEffortTier(rawLevel) : "";
		const includeThoughts = thinkingCfg.includeThoughts ?? thinkingCfg.include_thoughts;
		const rawBudget = thinkingCfg.thinkingBudget ?? thinkingCfg.thinking_budget;
		if (level) {
			openai.reasoning_effort = level;
		} else if (rawBudget === 0) {
			openai.reasoning_effort = "none";
		} else {
			const budget = Number(rawBudget || 0);
			if (budget > 0) {
				openai.reasoning_effort =
					budget <= 2048 ? "low" : budget <= 16384 ? "medium" : "high";
			} else if (includeThoughts === false) {
				openai.reasoning_effort = "none";
			}
		}
	}

	const sysInst = inner.systemInstruction ?? inner.system_instruction;
	if (sysInst) {
		const sysText = extractInstructionText(sysInst);
		if (sysText) {
			openai.messages.push({ role: "system", content: sysText });
		}
	}

	const toolCallIds = createToolCallIdPairing();
	let pendingToolFollowupParts = [];

	const flushToolFollowup = () => {
		if (pendingToolFollowupParts.length === 0) return;
		const content = pendingToolFollowupParts.every((p) => p.type === "text")
			? pendingToolFollowupParts.map((p) => p.text).join("\n")
			: pendingToolFollowupParts;
		openai.messages.push({
			role: "user",
			content,
		});
		pendingToolFollowupParts = [];
	};

	for (const content of inner.contents || []) {
		if (!content || !Array.isArray(content.parts)) continue;
		toolCallIds.beginContent(content);
		const rawRole = String(content.role || "user").toLowerCase();
		const role =
			rawRole === "model"
				? "assistant"
				: rawRole === "function" || rawRole === "tool"
					? "user"
					: rawRole;
		const textParts = [];
		const toolCalls = [];
		const toolResults = [];
		const toolMediaParts = [];
		let reasoningContent = "";
		let pendingThoughtSignature = null;

		for (const part of content.parts) {
			if (!part || typeof part !== "object") continue;
			const partSig = part.thoughtSignature ?? part.thought_signature;
			if (typeof partSig === "string" && partSig) {
				pendingThoughtSignature = partSig;
			}
			if (part.thought === true) {
				if (typeof part.text === "string" && part.text) reasoningContent += part.text;
				continue;
			}
			if (typeof part.text === "string" && part.text !== "") {
				textParts.push({ type: "text", text: part.text });
			}
			const mediaParts = geminiMediaPartToOpenAIParts(part);
			if (mediaParts.length > 0) {
				textParts.push(...mediaParts);
			}
			const fnCall = part.functionCall ?? part.function_call;
			if (fnCall && typeof fnCall === "object") {
				const name = fnCall.name || "tool";
				const id = toolCallIds.callId(fnCall);
				const sig =
					typeof partSig === "string" && partSig ? partSig : pendingThoughtSignature;
				pendingThoughtSignature = null;
				toolCalls.push({
					id,
					type: "function",
					...(typeof sig === "string" && sig ? { thought_signature: sig } : {}),
					function: {
						name,
						arguments:
							typeof fnCall.args === "string"
								? fnCall.args.trim()
									? fnCall.args
									: "{}"
								: JSON.stringify(fnCall.args ?? {}),
					},
				});
			}
			const fnResp = part.functionResponse ?? part.function_response;
			if (fnResp && typeof fnResp === "object") {
				const name = fnResp.name || "tool";
				const callId = toolCallIds.responseId(fnResp);
				const resp = fnResp.response;
				let payload =
					resp && typeof resp === "object" && "result" in resp
						? (resp.result === undefined ? {} : resp.result)
						: (resp ?? {});

				if (Array.isArray(fnResp.parts)) {
					const extraTexts = [];
					const attachedParts = [];
					for (const frPart of fnResp.parts) {
						if (!frPart || typeof frPart !== "object") continue;
						if (typeof frPart.text === "string" && frPart.text) {
							extraTexts.push(frPart.text);
						}
						attachedParts.push(...geminiMediaPartToOpenAIParts(frPart));
					}
					if (extraTexts.length > 0) {
						if (typeof payload === "string") {
							payload = payload ? `${payload}\n${extraTexts.join("\n")}` : extraTexts.join("\n");
						} else if (
							payload === null ||
							(typeof payload === "object" &&
								!Array.isArray(payload) &&
								Object.keys(payload).length === 0)
						) {
							payload = extraTexts.join("\n");
						} else {
							payload = { response: payload, text: extraTexts.join("\n") };
						}
					}
					if (attachedParts.length > 0) {
						toolMediaParts.push(
							{ type: "text", text: `[Attachment returned by ${name}]` },
							...attachedParts
						);
					}
				}

				toolResults.push({
					role: "tool",
					tool_call_id: callId,
					content:
						typeof payload === "string"
							? payload
							: (JSON.stringify(payload) ?? ""),
				});
			}
		}

		if (
			toolResults.length === 0 &&
			toolCalls.length === 0 &&
			textParts.length === 0 &&
			!reasoningContent
		) {
			continue;
		}

		// Keep all contiguous role:"tool" messages immediately after assistant.tool_calls
		// before emitting follow-up user media/text parts (satisfies OpenAI/Claude adjacency
		// and merges cleanly via OmniRoute's openai-to-gemini user-role merge).
		if (toolResults.length > 0) {
			for (const tr of toolResults) {
				openai.messages.push(tr);
			}
			if (role === "user") {
				if (textParts.length > 0) pendingToolFollowupParts.push(...textParts);
				if (toolMediaParts.length > 0) pendingToolFollowupParts.push(...toolMediaParts);
				continue;
			}
			if (toolMediaParts.length > 0) {
				pendingToolFollowupParts.push(...toolMediaParts);
			}
		}

		if (role !== "user") {
			flushToolFollowup();
		} else if (pendingToolFollowupParts.length > 0) {
			if (textParts.length > 0) {
				pendingToolFollowupParts.push(...textParts);
				flushToolFollowup();
				continue;
			}
			flushToolFollowup();
		}

		if (toolCalls.length > 0 || textParts.length > 0 || reasoningContent) {
			const msg = { role };
			if (textParts.length > 0) {
				msg.content = textParts.every((p) => p.type === "text")
					? textParts.map((p) => p.text).join(role === "assistant" ? "" : "\n")
					: textParts;
			}
			if (reasoningContent) msg.reasoning_content = reasoningContent;
			if (toolCalls.length > 0) msg.tool_calls = toolCalls;
			openai.messages.push(msg);
		}
	}

	flushToolFollowup();

	if (Array.isArray(inner.tools)) {
		const tools = [];
		const seenToolNames = new Set();
		const pushTool = (name, description, parameters) => {
			if (!name || seenToolNames.has(name)) return;
			seenToolNames.add(name);
			tools.push({
				type: "function",
				function: {
					name,
					description: description || "",
					parameters,
				},
			});
		};
		for (const tool of inner.tools) {
			if (!tool || typeof tool !== "object") continue;
			const toolType = typeof tool.type === "string" ? tool.type : "";
			const isGoogleSearch =
				(tool.googleSearch !== undefined && tool.googleSearch !== null && tool.googleSearch !== false) ||
				(tool.google_search !== undefined && tool.google_search !== null && tool.google_search !== false) ||
				(tool.googleSearchRetrieval !== undefined &&
					tool.googleSearchRetrieval !== null &&
					tool.googleSearchRetrieval !== false) ||
				(tool.google_search_retrieval !== undefined &&
					tool.google_search_retrieval !== null &&
					tool.google_search_retrieval !== false) ||
				toolType === "googleSearch" ||
				toolType === "google_search" ||
				toolType === "web_search" ||
				toolType === "web_search_preview";
			const decls = tool.functionDeclarations ?? tool.function_declarations;
			if (Array.isArray(decls)) {
				for (const fn of decls) {
					if (!fn || typeof fn !== "object" || typeof fn.name !== "string" || !fn.name.trim()) {
						continue;
					}
					pushTool(fn.name.trim(), fn.description, normalizeToolParameters(fn));
				}
				if (isGoogleSearch) {
					pushTool("google_search", "Search the web using Google Search.", {
						type: "object",
						properties: {},
					});
				}
				continue;
			}
			if (isGoogleSearch) {
				pushTool("google_search", "Search the web using Google Search.", {
					type: "object",
					properties: {},
				});
				continue;
			}
			if (
				(!toolType || toolType === "function") &&
				typeof tool.function?.name === "string" &&
				tool.function.name.trim()
			) {
				pushTool(
					tool.function.name.trim(),
					tool.function.description,
					normalizeToolParameters(tool.function)
				);
				continue;
			}
			if (
				(!toolType || toolType === "function") &&
				typeof tool.name === "string" &&
				tool.name.trim()
			) {
				pushTool(tool.name.trim(), tool.description, normalizeToolParameters(tool));
				continue;
			}
		}
		if (tools.length > 0) openai.tools = tools;
	}

	const toolChoice = convertToolChoice(inner.toolConfig ?? inner.tool_config);
	if (toolChoice !== undefined && openai.tools) {
		openai.tool_choice = toolChoice;
	}

	const sessionKey =
		inner.labels?.cascade_id ||
		(typeof inner.sessionId === "string" ? inner.sessionId : null) ||
		(typeof inner.session_id === "string" ? inner.session_id : null) ||
		(typeof body.sessionId === "string" ? body.sessionId : null) ||
		(typeof body.session_id === "string" ? body.session_id : null) ||
		null;

	return { openai, sessionKey };
}

function buildUsageMetadata(usage) {
	if (!usage) return undefined;
	const meta = {
		promptTokenCount: usage.prompt_tokens || 0,
		candidatesTokenCount: usage.completion_tokens || 0,
		totalTokenCount: usage.total_tokens || 0,
	};
	if (usage.completion_tokens_details?.reasoning_tokens) {
		meta.thoughtsTokenCount = usage.completion_tokens_details.reasoning_tokens;
	}
	if (usage.prompt_tokens_details?.cached_tokens) {
		meta.cachedContentTokenCount = usage.prompt_tokens_details.cached_tokens;
	}
	return meta;
}

function mapFinishReasonToCloudcode(finishReason) {
	const normalized = String(finishReason || "stop").trim().toLowerCase();
	switch (normalized) {
		case "length":
		case "max_tokens":
			return "MAX_TOKENS";
		case "content_filter":
		case "safety":
			return "SAFETY";
		case "recitation":
			return "RECITATION";
		case "malformed_function_call":
			return "MALFORMED_FUNCTION_CALL";
		case "stop":
		case "tool_calls":
		case "function_call":
		case "end_turn":
		default:
			return "STOP";
	}
}

function parseToolCallArgsObject(rawArgs) {
	if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
		return rawArgs;
	}
	const trimmed = typeof rawArgs === "string" ? rawArgs.trim() : "";
	if (!trimmed) return {};
	try {
		let parsed = JSON.parse(trimmed);
		if (typeof parsed === "string") {
			const inner = parsed.trim();
			if (inner.startsWith("{")) {
				parsed = JSON.parse(inner);
			}
		}
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

function flushAccumulatedToolCalls(state, parts) {
	const indices = Object.keys(state.toolCalls).sort((a, b) => Number(a) - Number(b));
	if (indices.length === 0) return;
	for (const idx of indices) {
		const acc = state.toolCalls[idx];
		if (!acc || !acc.name) continue;
		const args = parseToolCallArgsObject(acc.arguments);
		const sig = acc.thoughtSignature || state.pendingThoughtSignature || null;
		if (sig && !acc.thoughtSignature) {
			state.pendingThoughtSignature = null;
		}
		parts.push({
			...(sig ? { thoughtSignature: sig } : {}),
			functionCall: {
				...(acc.id ? { id: acc.id } : {}),
				name: acc.name,
				args,
			},
		});
	}
	state.toolCalls = {};
	state.toolCallIndexAliases = {};
	state.lastToolCallIndex = 0;
}

function ensureStateResponseId(state) {
	if (!state.responseId) {
		state.responseId = `resp_${Date.now()}`;
	}
	return state.responseId;
}

function imageItemToInlineDataPart(img) {
	const url =
		typeof img === "string"
			? img
			: typeof img?.image_url === "string"
				? img.image_url
				: typeof img?.image_url?.url === "string"
					? img.image_url.url
					: typeof img?.image === "string"
						? img.image
						: typeof img?.image?.url === "string"
							? img.image.url
							: typeof img?.url === "string"
								? img.url
								: "";
	if (!url.startsWith("data:")) return null;
	const comma = url.indexOf(",");
	if (comma === -1) return null;
	const mimeType = url.slice(5, comma).split(";")[0].trim() || "image/png";
	const data = url.slice(comma + 1);
	if (!data) return null;
	return { inlineData: { mimeType, data } };
}

function appendOpenAIContentToCloudcodeParts(content, parts, sig) {
	let attachedSig = false;
	if (typeof content === "string") {
		if (content) {
			if (typeof sig === "string" && sig) attachedSig = true;
			parts.push({
				text: content,
				...(typeof sig === "string" && sig ? { thoughtSignature: sig } : {}),
			});
		}
		return attachedSig;
	}
	if (!Array.isArray(content)) return false;
	for (const item of content) {
		if (!item) continue;
		if (typeof item === "string") {
			if (item) {
				if (typeof sig === "string" && sig) attachedSig = true;
				parts.push({
					text: item,
					...(typeof sig === "string" && sig ? { thoughtSignature: sig } : {}),
				});
			}
			continue;
		}
		if (typeof item !== "object") continue;
		if (item.type === "text" && typeof item.text === "string" && item.text) {
			if (typeof sig === "string" && sig) attachedSig = true;
			parts.push({
				text: item.text,
				...(typeof sig === "string" && sig ? { thoughtSignature: sig } : {}),
			});
			continue;
		}
		const imgPart = imageItemToInlineDataPart(item);
		if (imgPart) parts.push(imgPart);
	}
	return attachedSig;
}

function inferNumericErrorCode(err, fallbackCode = 502) {
	for (const candidate of [err?.code, err?.status_code, err?.status]) {
		if (typeof candidate === "number" && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599) {
			return candidate;
		}
		if (typeof candidate === "string" && /^\d{3}$/.test(candidate.trim())) {
			const n = Number(candidate.trim());
			if (n >= 400 && n <= 599) return n;
		}
	}
	const tag = `${err?.type || ""} ${err?.code || ""} ${err?.message || ""}`.toLowerCase();
	if (
		tag.includes("rate_limit") ||
		tag.includes("rate limit") ||
		tag.includes("too many requests") ||
		tag.includes("quota") ||
		tag.includes("resource_exhausted")
	) {
		return 429;
	}
	if (tag.includes("authentication") || tag.includes("invalid_api_key") || tag.includes("unauthenticated")) return 401;
	if (tag.includes("permission")) return 403;
	if (tag.includes("invalid_request") || tag.includes("bad_request") || tag.includes("context_length")) return 400;
	if (tag.includes("not_found")) return 404;
	if (tag.includes("timeout") || tag.includes("deadline_exceeded")) return 504;
	return fallbackCode;
}

function normalizeCloudcodeError(err, fallbackCode = 502) {
	if (!err || typeof err !== "object") {
		return buildCloudcodeSseError(
			fallbackCode,
			typeof err === "string" && err ? err : "Upstream error",
			statusToCloudcodeStatus(fallbackCode)
		);
	}
	const code = inferNumericErrorCode(err, fallbackCode);
	const rawStatus = typeof err.status === "string" ? err.status.trim() : "";
	const status = /^[A-Z][A-Z0-9_]+$/.test(rawStatus)
		? rawStatus
		: statusToCloudcodeStatus(code);
	const message =
		typeof err.message === "string" && err.message.trim()
			? err.message
			: JSON.stringify(err);
	return buildCloudcodeSseError(code, message, status);
}

function extractReasoningText(obj) {
	if (!obj || typeof obj !== "object") return "";
	const raw = obj.reasoning_content ?? obj.reasoning;
	if (typeof raw === "string") return raw;
	if (Array.isArray(raw)) {
		return raw
			.map((item) =>
				typeof item === "string"
					? item
					: item && typeof item === "object"
						? typeof item.text === "string"
							? item.text
							: typeof item.content === "string"
								? item.content
								: ""
						: ""
			)
			.join("");
	}
	if (raw && typeof raw === "object") {
		if (typeof raw.text === "string") return raw.text;
		if (typeof raw.content === "string") return raw.content;
	}
	if (Array.isArray(obj.reasoning_details)) {
		return obj.reasoning_details
			.map((item) =>
				item && typeof item === "object"
					? typeof item.text === "string"
						? item.text
						: typeof item.content === "string"
							? item.content
							: ""
					: ""
			)
			.join("");
	}
	return "";
}

function hasNonEmptyOpenAITextContent(content) {
	if (typeof content === "string") return content.length > 0;
	if (!Array.isArray(content)) return false;
	return content.some(
		(item) =>
			(typeof item === "string" && item.length > 0) ||
			(item && typeof item === "object" && item.type === "text" && typeof item.text === "string" && item.text.length > 0)
	);
}

function extractThoughtSignatureFromObj(obj) {
	if (!obj || typeof obj !== "object") return null;
	const sig =
		obj.thought_signature ??
		obj.thoughtSignature ??
		obj.extra_content?.google?.thought_signature ??
		obj.extra_content?.google?.thoughtSignature ??
		obj.function?.thought_signature ??
		obj.function?.thoughtSignature;
	return typeof sig === "string" && sig ? sig : null;
}

function convertOpenAIChunkToCloudcode(chunk, state) {
	if (!chunk || typeof chunk !== "object") return null;
	if (chunk.response?.error) {
		state.sawError = true;
		return normalizeCloudcodeError(chunk.response.error);
	}
	if (chunk.response?.candidates) {
		state.sawOutput = true;
		if (Array.isArray(chunk.response.candidates) && chunk.response.candidates.some((c) => c?.finishReason)) {
			state.finished = true;
		}
		return chunk;
	}
	if (chunk.candidates) {
		state.sawOutput = true;
		if (Array.isArray(chunk.candidates) && chunk.candidates.some((c) => c?.finishReason)) {
			state.finished = true;
		}
		return { response: chunk };
	}
	if (!state.responseId && chunk.id && chunk.id !== "chatcmpl-keepalive") {
		state.responseId = chunk.id;
	}
	if (!state.modelVersion && chunk.model && chunk.model !== "keepalive") {
		state.modelVersion = chunk.model;
	}
	if (chunk.usage) {
		state.usage = chunk.usage;
	}
	if (chunk.error || chunk.type === "error") {
		state.sawError = true;
		return normalizeCloudcodeError(chunk.error ?? chunk);
	}

	const choice = chunk.choices?.[0];
	if (choice?.error) {
		state.sawError = true;
		return normalizeCloudcodeError(choice.error);
	}
	if (!choice) {
		if (chunk.usage && state.finished) {
			return {
				response: {
					candidates: [{ content: { role: "model", parts: [] } }],
					modelVersion: state.modelVersion || "",
					responseId: ensureStateResponseId(state),
					usageMetadata: buildUsageMetadata(chunk.usage),
				},
			};
		}
		return null;
	}

	const delta = choice.delta || choice.message || {};
	const finishReason = choice.finish_reason;
	const parts = [];
	const hasToolCalls = Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0;
	const ownDeltaSig = extractThoughtSignatureFromObj(delta);
	if (ownDeltaSig) {
		state.pendingThoughtSignature = ownDeltaSig;
	}
	const deltaSig = ownDeltaSig ?? state.pendingThoughtSignature ?? null;

	const reasoning = extractReasoningText(delta);
	const hasTextContent = hasNonEmptyOpenAITextContent(delta.content);
	if (reasoning) {
		const attachSig = !hasToolCalls && !hasTextContent && typeof deltaSig === "string" && deltaSig;
		parts.push({
			thought: true,
			text: reasoning,
			...(attachSig ? { thoughtSignature: deltaSig } : {}),
		});
		if (attachSig) {
			state.pendingThoughtSignature = null;
		}
	}
	if (delta.content) {
		const usedSig = appendOpenAIContentToCloudcodeParts(delta.content, parts, hasToolCalls ? null : deltaSig);
		if (usedSig) state.pendingThoughtSignature = null;
	}
	if (Array.isArray(delta.images)) {
		for (const img of delta.images) {
			const part = imageItemToInlineDataPart(img);
			if (part) parts.push(part);
		}
	}
	if (Array.isArray(delta.tool_calls)) {
		if (!state.toolCallIndexAliases) state.toolCallIndexAliases = {};
		for (const tc of delta.tool_calls) {
			const hasRawIdx = tc.index !== undefined && tc.index !== null;
			let idx = hasRawIdx ? (state.toolCallIndexAliases[tc.index] ?? tc.index) : undefined;
			if (idx === undefined || idx === null) {
				if (tc.id) {
					const existingIdx = Object.keys(state.toolCalls).find(
						(k) => state.toolCalls[k]?.id === tc.id
					);
					if (existingIdx !== undefined) {
						idx = Number(existingIdx);
					} else {
						const used = Object.keys(state.toolCalls).map((k) => Number(k));
						idx = used.length > 0 ? Math.max(...used) + 1 : 0;
					}
				} else {
					idx = state.lastToolCallIndex ?? 0;
				}
			} else if (tc.id && state.toolCalls[idx]?.id && state.toolCalls[idx].id !== tc.id) {
				const existingIdx = Object.keys(state.toolCalls).find(
					(k) => state.toolCalls[k]?.id === tc.id
				);
				if (existingIdx !== undefined) {
					idx = Number(existingIdx);
				} else {
					const used = Object.keys(state.toolCalls).map((k) => Number(k));
					idx = used.length > 0 ? Math.max(...used) + 1 : 0;
				}
				if (hasRawIdx) state.toolCallIndexAliases[tc.index] = idx;
			}
			state.lastToolCallIndex = idx;
			if (!state.toolCalls[idx]) {
				state.toolCalls[idx] = { id: "", name: "", arguments: "", thoughtSignature: null };
			}
			const acc = state.toolCalls[idx];
			if (tc.id) acc.id = tc.id;
			if (tc.function?.name && (acc.name === "" || tc.function.name !== acc.name)) {
				acc.name += tc.function.name;
			}
			if (tc.function?.arguments !== undefined && tc.function?.arguments !== null) {
				if (typeof tc.function.arguments === "string") {
					acc.arguments += tc.function.arguments;
				} else if (typeof tc.function.arguments === "object") {
					acc.arguments = JSON.stringify(tc.function.arguments);
				}
			}
			const tcSig = extractThoughtSignatureFromObj(tc);
			const sig = tcSig ?? (acc.thoughtSignature ? null : state.pendingThoughtSignature);
			if (typeof sig === "string" && sig) {
				acc.thoughtSignature = sig;
				state.pendingThoughtSignature = null;
			}
		}
		if (parts.length === 0 && !finishReason) return null;
	}

	if (finishReason) {
		flushAccumulatedToolCalls(state, parts);
		state.finished = true;
	}

	if (parts.length === 0 && !finishReason) {
		if (state.finished && chunk.usage) {
			return {
				response: {
					candidates: [{ content: { role: "model", parts: [] } }],
					modelVersion: state.modelVersion || "",
					responseId: ensureStateResponseId(state),
					usageMetadata: buildUsageMetadata(chunk.usage),
				},
			};
		}
		return null;
	}
	if (parts.length === 0 && finishReason) {
		const trailingSig = state.pendingThoughtSignature;
		if (trailingSig) state.pendingThoughtSignature = null;
		parts.push({
			text: "",
			...(trailingSig ? { thoughtSignature: trailingSig } : {}),
		});
	}

	state.sawOutput = true;
	const candidate = { content: { role: "model", parts } };
	if (finishReason) {
		candidate.finishReason = mapFinishReasonToCloudcode(finishReason);
	}

	const response = {
		candidates: [candidate],
		modelVersion: state.modelVersion || "",
		responseId: ensureStateResponseId(state),
	};

	const usage = chunk.usage || state.usage;
	if (usage) {
		response.usageMetadata = buildUsageMetadata(usage);
	}

	return { response };
}

function convertOpenAINonStreamToCloudcode(body) {
	if (!body || typeof body !== "object") {
		return { error: { code: 502, message: "Invalid JSON response from upstream", status: "UNAVAILABLE" } };
	}
	if (body.response?.error) {
		return normalizeCloudcodeError(body.response.error);
	}
	if (body.response?.candidates) {
		return body;
	}
	if (body.candidates) {
		return { response: body };
	}
	if (body.error || body.type === "error") {
		return normalizeCloudcodeError(body.error ?? body);
	}
	const choice = body.choices?.[0];
	if (choice?.error) {
		return normalizeCloudcodeError(choice.error);
	}
	if (!choice || !choice.message) {
		return { error: { code: 502, message: "Empty response choices from upstream", status: "UNAVAILABLE" } };
	}
	const msg = choice.message;
	const parts = [];
	const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
	const hasToolCalls = toolCalls.length > 0;
	let pendingMsgSig = extractThoughtSignatureFromObj(msg);
	const reasoning = extractReasoningText(msg);
	const hasTextContent = hasNonEmptyOpenAITextContent(msg.content);
	if (reasoning) {
		const attachSig = !hasToolCalls && !hasTextContent && typeof pendingMsgSig === "string" && pendingMsgSig;
		parts.push({
			thought: true,
			text: reasoning,
			...(attachSig ? { thoughtSignature: pendingMsgSig } : {}),
		});
		if (attachSig) pendingMsgSig = null;
	}
	if (msg.content) {
		const usedSig = appendOpenAIContentToCloudcodeParts(msg.content, parts, hasToolCalls ? null : pendingMsgSig);
		if (usedSig) pendingMsgSig = null;
	}
	if (Array.isArray(msg.images)) {
		for (const img of msg.images) {
			const part = imageItemToInlineDataPart(img);
			if (part) parts.push(part);
		}
	}
	for (const tc of toolCalls) {
		if (!tc?.function?.name) continue;
		const args = parseToolCallArgsObject(tc.function.arguments);
		const sig = extractThoughtSignatureFromObj(tc) ?? pendingMsgSig;
		if (sig) pendingMsgSig = null;
		parts.push({
			...(typeof sig === "string" && sig ? { thoughtSignature: sig } : {}),
			functionCall: {
				...(tc.id ? { id: tc.id } : {}),
				name: tc.function.name,
				args,
			},
		});
	}
	if (parts.length === 0) {
		parts.push({ text: "" });
	}
	const response = {
		candidates: [
			{
				content: { role: "model", parts },
				finishReason: mapFinishReasonToCloudcode(choice.finish_reason),
			},
		],
		modelVersion: body.model || "",
		responseId: body.id || `resp_${Date.now()}`,
	};
	if (body.usage) {
		response.usageMetadata = buildUsageMetadata(body.usage);
	}
	return { response };
}

function writeWithBackpressure(res, chunk) {
	if (res.closed || res.destroyed || res.writableEnded) return Promise.resolve();
	try {
		if (res.write(chunk)) return Promise.resolve();
	} catch {
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		const done = () => {
			res.off("drain", done);
			res.off("close", done);
			res.off("error", done);
			resolve();
		};
		res.once("drain", done);
		res.once("close", done);
		res.once("error", done);
	});
}

function buildCloudcodeSseError(code, message, status = "UNAVAILABLE") {
	return {
		error: {
			code,
			message: String(message || "Upstream error"),
			status,
		},
	};
}

function statusToCloudcodeStatus(code) {
	if (code === 400) return "INVALID_ARGUMENT";
	if (code === 401) return "UNAUTHENTICATED";
	if (code === 403) return "PERMISSION_DENIED";
	if (code === 404) return "NOT_FOUND";
	if (code === 429) return "RESOURCE_EXHAUSTED";
	if (code === 504) return "DEADLINE_EXCEEDED";
	return "UNAVAILABLE";
}

function openUpstreamRequest(
	targetUrl,
	{
		method = "POST",
		headers = {},
		bodyStr = "",
		connectTimeoutMs: connMs = connectTimeoutMs,
		upstreamTimeoutMs: idleMs = upstreamTimeoutMs,
		signal,
	}
) {
	return new Promise((resolve, reject) => {
		let parsedUrl;
		try {
			parsedUrl = new URL(targetUrl);
		} catch (err) {
			reject(err);
			return;
		}
		const transport = parsedUrl.protocol === "https:" ? https : http;
		const bodyBuf = Buffer.isBuffer(bodyStr)
			? bodyStr
			: Buffer.from(String(bodyStr || ""), "utf8");
		let settled = false;
		let connectTimer = null;
		let activeRes = null;
		let boundSocket = null;

		if (signal?.aborted) {
			const err = new Error("Request aborted");
			err.name = "AbortError";
			reject(err);
			return;
		}

		const clearConnectTimer = () => {
			if (connectTimer) {
				clearTimeout(connectTimer);
				connectTimer = null;
			}
		};

		const onSocketConnect = () => {
			clearConnectTimer();
		};

		const cleanup = () => {
			clearConnectTimer();
			if (boundSocket) {
				boundSocket.off("connect", onSocketConnect);
				boundSocket = null;
			}
			signal?.removeEventListener("abort", onAbort);
		};

		const fail = (err) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(err);
		};

		const reqHeaders = { ...headers };
		if (bodyBuf.length > 0 || (method !== "GET" && method !== "HEAD")) {
			reqHeaders["Content-Length"] = String(bodyBuf.length);
		}

		const req = transport.request(
			{
				protocol: parsedUrl.protocol,
				hostname: parsedUrl.hostname.replace(/^\[|\]$/g, ""),
				port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
				path: `${parsedUrl.pathname}${parsedUrl.search}`,
				method,
				headers: reqHeaders,
				agent: false,
				timeout: 0,
			},
			(upstreamRes) => {
				if (settled) {
					upstreamRes.destroy();
					return;
				}
				settled = true;
				activeRes = upstreamRes;
				// Prevent uncaught 'error' event crashes if the socket resets between resolve() and consumer iteration.
				upstreamRes.on("error", () => {});
				cleanup();
				upstreamRes.socket?.setNoDelay?.(true);
				if (idleMs > 0) {
					upstreamRes.setTimeout?.(idleMs, () => {
						const err = new Error(`upstream idle timeout after ${idleMs}ms`);
						err.code = "ETIMEDOUT";
						upstreamRes.destroy(err);
						req.destroy(err);
					});
				} else {
					upstreamRes.socket?.setTimeout?.(0);
				}
				resolve({ req, res: upstreamRes });
			}
		);

		const onAbort = () => {
			const err = new Error("Request aborted");
			err.name = "AbortError";
			req.destroy(err);
			fail(err);
		};

		if (signal?.aborted) {
			onAbort();
			return;
		}
		signal?.addEventListener("abort", onAbort, { once: true });

		if (connMs > 0) {
			connectTimer = setTimeout(() => {
				const err = new Error(`connect timeout after ${connMs}ms`);
				err.code = "ETIMEDOUT";
				req.destroy(err);
				fail(err);
			}, connMs);
			connectTimer.unref?.();
		}

		req.on("socket", (socket) => {
			socket.setNoDelay(true);
			socket.setTimeout(idleMs);
			if (!socket.connecting) {
				clearConnectTimer();
			} else {
				boundSocket = socket;
				socket.once("connect", onSocketConnect);
			}
		});

		if (idleMs > 0) {
			req.on("timeout", () => {
				if (settled) return;
				const err = new Error(`upstream timeout after ${idleMs}ms`);
				err.code = "ETIMEDOUT";
				req.destroy(err);
				fail(err);
			});
		}

		req.on("error", (err) => {
			if (!settled) {
				fail(err);
				return;
			}
			if (activeRes && !activeRes.complete && !activeRes.destroyed) {
				activeRes.destroy(err);
			}
		});
		if (bodyBuf.length > 0) req.write(bodyBuf);
		req.end();
	});
}

async function readStreamText(stream) {
	const chunks = [];
	for await (const chunk of stream) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

const SSE_HEADERS = {
	"Content-Type": "text/event-stream; charset=utf-8",
	"Cache-Control": "no-cache",
	Connection: "keep-alive",
	"X-Accel-Buffering": "no",
};

async function handleAntigravityTranslate(req, res) {
	const chunks = [];
	try {
		for await (const chunk of req) chunks.push(chunk);
	} catch (err) {
		if (!res.headersSent && !res.destroyed && !res.writableEnded) {
			res.writeHead(400, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: `Request read error: ${err?.message || err}` } }));
		}
		return;
	}

	let body;
	try {
		body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch (err) {
		if (!res.headersSent && !res.destroyed && !res.writableEnded) {
			res.writeHead(400, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: `Invalid JSON: ${err.message}` } }));
		}
		return;
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		if (!res.headersSent && !res.destroyed && !res.writableEnded) {
			res.writeHead(400, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "Invalid JSON: request body must be an object" } }));
		}
		return;
	}

	const { openai, sessionKey } = convertCloudcodeToOpenAI(body);
	const headers = {
		"Content-Type": "application/json",
		...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
		...(req.headers["x-omniroute-source"]
			? { "x-omniroute-source": String(req.headers["x-omniroute-source"]) }
			: {}),
		...(req.headers["x-omniroute-agent"]
			? { "x-omniroute-agent": String(req.headers["x-omniroute-agent"]) }
			: {}),
		...(sessionKey
			? {
					"x-omniroute-session": String(sessionKey),
					"x-omniroute-session-id": String(sessionKey),
				}
			: {}),
	};
	const bodyStr = JSON.stringify(openai);

	const abort = new AbortController();
	const onResClose = () => {
		if (!res.writableFinished) {
			abort.abort();
		}
	};
	const onResError = () => {
		abort.abort();
	};
	res.once("close", onResClose);
	res.on("error", onResError);
	res.socket?.setNoDelay?.(true);

	let lastWriteAt = Date.now();
	let keepaliveTimer = null;
	let earlyKeepaliveTimer = null;
	let writeChain = Promise.resolve();

	const stopKeepalives = () => {
		if (earlyKeepaliveTimer) {
			clearTimeout(earlyKeepaliveTimer);
			earlyKeepaliveTimer = null;
		}
		if (keepaliveTimer) {
			clearInterval(keepaliveTimer);
			keepaliveTimer = null;
		}
	};

	const enqueueWrite = (chunkStr) => {
		writeChain = writeChain
			.then(async () => {
				if (abort.signal.aborted || res.closed || res.destroyed || res.writableEnded) return;
				lastWriteAt = Date.now();
				await writeWithBackpressure(res, chunkStr);
			})
			.catch(() => {});
		return writeChain;
	};

	const startKeepaliveTimer = () => {
		if (keepaliveTimer || sseKeepaliveIntervalMs <= 0) return;
		const tickMs = Math.max(250, Math.min(1000, sseKeepaliveIntervalMs));
		keepaliveTimer = setInterval(() => {
			if (
				abort.signal.aborted ||
				res.closed ||
				res.destroyed ||
				res.writableEnded ||
				res.writableNeedDrain
			) {
				return;
			}
			if (Date.now() - lastWriteAt >= sseKeepaliveIntervalMs) {
				void enqueueWrite(": keepalive\n\n");
			}
		}, tickMs);
		keepaliveTimer.unref?.();
	};

	const ensureSseHead = () => {
		if (abort.signal.aborted || res.closed || res.destroyed || res.writableEnded) return false;
		if (!res.headersSent) {
			res.writeHead(200, SSE_HEADERS);
			res.flushHeaders?.();
		}
		startKeepaliveTimer();
		return true;
	};

	if (earlyKeepaliveMs > 0) {
		earlyKeepaliveTimer = setTimeout(() => {
			if (ensureSseHead()) {
				void enqueueWrite(": keepalive\n\n");
			}
		}, earlyKeepaliveMs);
		earlyKeepaliveTimer.unref?.();
	}

	let upstreamConn = null;
	let lastErr = null;
	try {
		for (let i = 0; i < omnirouteBaseUrls.length; i += 1) {
			const baseUrl = omnirouteBaseUrls[i];
			const hasFallback = i < omnirouteBaseUrls.length - 1;
			try {
				upstreamConn = await openUpstreamRequest(`${baseUrl}/v1/chat/completions`, {
					headers,
					bodyStr,
					connectTimeoutMs,
					signal: abort.signal,
				});
				break;
			} catch (err) {
				lastErr = err;
				if (abort.signal.aborted || !hasFallback) break;
			}
		}

		if (earlyKeepaliveTimer) {
			clearTimeout(earlyKeepaliveTimer);
			earlyKeepaliveTimer = null;
		}

		if (!upstreamConn) {
			stopKeepalives();
			if (!abort.signal.aborted && !res.destroyed && !res.writableEnded) {
				const msg = lastErr?.message || "Upstream OmniRoute unreachable";
				if (!res.headersSent) {
					res.writeHead(502, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: { message: msg } }));
				} else {
					await enqueueWrite(
						`data: ${JSON.stringify(buildCloudcodeSseError(502, msg, "UNAVAILABLE"))}\n\n`
					);
					if (!res.writableEnded && !res.destroyed) res.end();
				}
			}
			return;
		}

		const upstreamRes = upstreamConn.res;
		const statusCode = upstreamRes.statusCode || 502;
		const upstreamContentType = String(upstreamRes.headers["content-type"] || "");

		const onAbortStream = () => {
			upstreamConn?.req.destroy();
			upstreamRes.destroy();
		};
		if (abort.signal.aborted) {
			onAbortStream();
			return;
		}
		abort.signal.addEventListener("abort", onAbortStream, { once: true });

		try {
			if (statusCode < 200 || statusCode >= 300) {
				const errText = await readStreamText(upstreamRes).catch(() => "");
				stopKeepalives();
				if (!abort.signal.aborted && !res.destroyed && !res.writableEnded) {
					if (!res.headersSent) {
						res.writeHead(statusCode, {
							"Content-Type": upstreamContentType || "application/json",
						});
						res.end(errText);
					} else {
						let errObj = null;
						try {
							const parsedErr = JSON.parse(errText);
							if (parsedErr && typeof parsedErr === "object" && !Array.isArray(parsedErr)) {
								const innerErr =
									parsedErr.error && typeof parsedErr.error === "object" && !Array.isArray(parsedErr.error)
										? parsedErr.error
										: parsedErr;
								const errMsg =
									parsedErr?.error?.message ||
									(typeof parsedErr?.error === "string" ? parsedErr.error : "") ||
									parsedErr?.message ||
									errText;
								errObj = normalizeCloudcodeError(
									{ ...innerErr, message: errMsg || `Upstream HTTP ${statusCode}` },
									statusCode
								);
							}
						} catch {}
						if (!errObj) {
							errObj = buildCloudcodeSseError(
								statusCode,
								errText || `Upstream HTTP ${statusCode}`,
								statusToCloudcodeStatus(statusCode)
							);
						}
						await enqueueWrite(`data: ${JSON.stringify(errObj)}\n\n`);
						await writeChain;
						if (!res.writableEnded && !res.destroyed) res.end();
					}
				}
				return;
			}

			if (!ensureSseHead()) {
				onAbortStream();
				return;
			}

			// Non-SSE JSON fallback (if upstream answered with a single OpenAI completion object).
			if (upstreamContentType.toLowerCase().includes("application/json")) {
				const rawJson = await readStreamText(upstreamRes);
				stopKeepalives();
				if (!upstreamRes.complete) {
					throw new Error("Upstream JSON response truncated before completion");
				}
				let parsed = null;
				try {
					parsed = JSON.parse(rawJson);
				} catch {}
				const translated = convertOpenAINonStreamToCloudcode(parsed);
				if (translated.error) {
					console.error(`[bridge] upstream JSON error: ${JSON.stringify(translated.error)}`);
				}
				await enqueueWrite(`data: ${JSON.stringify(translated)}\n\n`);
				await writeChain;
				if (!res.writableEnded && !res.destroyed) res.end();
				return;
			}

			const decoder = new TextDecoder();
			const state = {
				toolCalls: {},
				lastToolCallIndex: 0,
				responseId: null,
				modelVersion: null,
				pendingThoughtSignature: null,
				usage: null,
				finished: false,
				sawDone: false,
				sawOutput: false,
				sawError: false,
				sawSseLine: false,
			};
			let buffer = "";
			let nonSseBuffer = "";
			const MAX_NON_SSE_FALLBACK_BYTES = 2 * 1024 * 1024;
			let currentEvent = "";

			const buildClosingResponse = (remainingParts) => ({
				response: {
					candidates: [
						{
							content: {
								role: "model",
								parts: remainingParts.length > 0 ? remainingParts : [{ text: "" }],
							},
							finishReason: "STOP",
						},
					],
					modelVersion: state.modelVersion || "",
					responseId: ensureStateResponseId(state),
					...(state.usage ? { usageMetadata: buildUsageMetadata(state.usage) } : {}),
				},
			});

			const processLine = (rawLine, batch) => {
				const line = rawLine.trim();
				if (!line) {
					currentEvent = "";
					return;
				}
				if (line.startsWith(":")) {
					state.sawSseLine = true;
					nonSseBuffer = "";
					return;
				}
				if (line.startsWith("event:")) {
					state.sawSseLine = true;
					nonSseBuffer = "";
					currentEvent = line.slice(6).trim().toLowerCase();
					return;
				}
				if (!line.startsWith("data:")) {
					if (
						!state.sawSseLine &&
						!state.sawOutput &&
						!state.sawDone &&
						!state.sawError &&
						nonSseBuffer.length < MAX_NON_SSE_FALLBACK_BYTES
					) {
						nonSseBuffer += (nonSseBuffer ? "\n" : "") + line;
					}
					return;
				}
				state.sawSseLine = true;
				nonSseBuffer = "";
				const eventName = currentEvent;
				currentEvent = "";
				const data = line.slice(5).trim();
				if (!data) return;
				if (eventName === "ping" || eventName === "keepalive" || eventName === "heartbeat") {
					return;
				}
				if (data === "[DONE]") {
					state.sawDone = true;
					const remainingParts = [];
					flushAccumulatedToolCalls(state, remainingParts);
					if (remainingParts.length > 0) {
						state.finished = true;
						state.sawOutput = true;
						batch.push(`data: ${JSON.stringify(buildClosingResponse(remainingParts))}\n\n`);
					}
					return;
				}
				let parsed;
				try {
					parsed = JSON.parse(data);
				} catch {
					if (eventName === "error") {
						state.sawError = true;
						const errObj = buildCloudcodeSseError(502, data, "UNAVAILABLE");
						console.error(`[bridge] upstream SSE error: ${JSON.stringify(errObj.error)}`);
						batch.push(`data: ${JSON.stringify(errObj)}\n\n`);
					}
					return;
				}
				if (eventName === "error" && !parsed?.error && !parsed?.response?.error) {
					state.sawError = true;
					const errObj = normalizeCloudcodeError(parsed);
					console.error(`[bridge] upstream SSE error: ${JSON.stringify(errObj.error)}`);
					batch.push(`data: ${JSON.stringify(errObj)}\n\n`);
					return;
				}
				const translated = convertOpenAIChunkToCloudcode(parsed, state);
				if (translated) {
					if (translated.error) {
						console.error(`[bridge] upstream SSE error: ${JSON.stringify(translated.error)}`);
					}
					batch.push(`data: ${JSON.stringify(translated)}\n\n`);
				}
			};

			try {
				for await (const rawChunk of upstreamRes) {
					if (abort.signal.aborted) break;
					buffer += decoder.decode(rawChunk, { stream: true });
					const lines = buffer.split("\n");
					buffer = lines.pop() ?? "";
					const batch = [];
					for (const rawLine of lines) {
						processLine(rawLine, batch);
					}
					if (batch.length > 0) {
						await enqueueWrite(batch.join(""));
					}
				}

				if (!abort.signal.aborted) {
					stopKeepalives();
					buffer += decoder.decode();
					const batch = [];
					if (buffer.trim()) {
						for (const rawLine of buffer.split("\n")) {
							processLine(rawLine, batch);
						}
					}
					if (
						upstreamRes.complete &&
						!state.sawSseLine &&
						!state.sawOutput &&
						!state.sawDone &&
						!state.sawError &&
						nonSseBuffer.trim()
					) {
						try {
							const parsedJson = JSON.parse(nonSseBuffer.trim());
							if (parsedJson && typeof parsedJson === "object") {
								const translated = convertOpenAINonStreamToCloudcode(parsedJson);
								if (translated.error) {
									state.sawError = true;
									console.error(
										`[bridge] upstream mislabeled JSON error: ${JSON.stringify(translated.error)}`
									);
								} else {
									state.sawOutput = true;
									state.finished = true;
								}
								batch.push(`data: ${JSON.stringify(translated)}\n\n`);
							}
						} catch {}
					}
					if (!upstreamRes.complete && !state.sawDone && !state.finished && !state.sawError) {
						throw new Error("Upstream stream truncated before completion");
					}
					if (!state.finished && !state.sawError) {
						if (state.sawDone) {
							const remainingParts = [];
							flushAccumulatedToolCalls(state, remainingParts);
							if (remainingParts.length > 0 || state.sawOutput) {
								state.finished = true;
								batch.push(`data: ${JSON.stringify(buildClosingResponse(remainingParts))}\n\n`);
							} else {
								state.sawError = true;
								batch.push(
									`data: ${JSON.stringify(
										buildCloudcodeSseError(502, "Upstream returned an empty stream", "UNAVAILABLE")
									)}\n\n`
								);
							}
						} else {
							state.sawError = true;
							batch.push(
								`data: ${JSON.stringify(
									buildCloudcodeSseError(
										502,
										"Upstream stream closed before completion",
										"UNAVAILABLE"
									)
								)}\n\n`
							);
						}
					}
					if (batch.length > 0) {
						await enqueueWrite(batch.join(""));
					}
					await writeChain;
					if (!res.writableEnded && !res.destroyed) res.end();
				}
			} catch (err) {
				stopKeepalives();
				if (!abort.signal.aborted) {
					const msg = err?.message || String(err);
					if (state.finished || state.sawError) {
						await writeChain;
						if (!res.writableEnded && !res.destroyed) res.end();
					} else if (state.sawDone && state.sawOutput) {
						const remainingParts = [];
						flushAccumulatedToolCalls(state, remainingParts);
						state.finished = true;
						await enqueueWrite(
							`data: ${JSON.stringify(buildClosingResponse(remainingParts))}\n\n`
						);
						await writeChain;
						if (!res.writableEnded && !res.destroyed) res.end();
					} else {
						console.error(`[bridge] upstream stream read error: ${msg}`);
						if (!res.destroyed && !res.writableEnded) {
							await enqueueWrite(
								`data: ${JSON.stringify(
									buildCloudcodeSseError(502, `Upstream stream interrupted: ${msg}`, "UNAVAILABLE")
								)}\n\n`
							);
							await writeChain;
							if (!res.writableEnded && !res.destroyed) res.end();
						}
					}
				}
			}
		} finally {
			abort.signal.removeEventListener("abort", onAbortStream);
			if (abort.signal.aborted) {
				onAbortStream();
			} else if (!upstreamRes.complete && !upstreamRes.destroyed) {
				upstreamRes.destroy();
			}
		}
	} catch (err) {
		stopKeepalives();
		if (!abort.signal.aborted && !res.destroyed && !res.writableEnded) {
			const msg = err?.message || String(err);
			console.error(`[bridge] handleAntigravityTranslate error: ${msg}`);
			if (!res.headersSent) {
				res.writeHead(502, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: { message: msg } }));
			} else {
				await enqueueWrite(
					`data: ${JSON.stringify(buildCloudcodeSseError(502, msg, "UNAVAILABLE"))}\n\n`
				);
				await writeChain;
				if (!res.writableEnded && !res.destroyed) res.end();
			}
		}
	} finally {
		stopKeepalives();
		res.off("close", onResClose);
		res.off("error", onResError);
	}
}

const HOP_BY_HOP_HEADERS = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
	"expect",
	"host",
	"content-length",
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

function filterForwardHeaders(rawHeaders) {
	const out = {};
	for (const [key, val] of Object.entries(rawHeaders || {})) {
		if (val === undefined) continue;
		const lower = key.toLowerCase();
		if (HOP_BY_HOP_HEADERS.has(lower)) continue;
		out[key] = Array.isArray(val) ? val.join(", ") : String(val);
	}
	return out;
}

async function handleRouterPassthrough(req, res) {
	const chunks = [];
	try {
		for await (const chunk of req) chunks.push(chunk);
	} catch (err) {
		if (!res.headersSent && !res.destroyed && !res.writableEnded) {
			res.writeHead(400, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: `Request read error: ${err?.message || err}` } }));
		}
		return;
	}

	const bodyBuf = Buffer.concat(chunks);
	const headers = filterForwardHeaders(req.headers);
	const abort = new AbortController();
	const onResClose = () => {
		if (!res.writableFinished) {
			abort.abort();
		}
	};
	const onResError = () => {
		abort.abort();
	};
	res.once("close", onResClose);
	res.on("error", onResError);
	res.socket?.setNoDelay?.(true);

	let upstreamConn = null;
	let lastErr = null;
	try {
		for (let i = 0; i < omnirouteBaseUrls.length; i += 1) {
			const baseUrl = omnirouteBaseUrls[i];
			const hasFallback = i < omnirouteBaseUrls.length - 1;
			try {
				upstreamConn = await openUpstreamRequest(`${baseUrl}${req.url}`, {
					method: req.method || "POST",
					headers,
					bodyStr: bodyBuf,
					connectTimeoutMs,
					signal: abort.signal,
				});
				break;
			} catch (err) {
				lastErr = err;
				if (abort.signal.aborted || !hasFallback) break;
			}
		}

		if (!upstreamConn) {
			if (!abort.signal.aborted && !res.destroyed && !res.writableEnded) {
				res.writeHead(502, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						error: { message: lastErr?.message || "Upstream OmniRoute unreachable" },
					})
				);
			}
			return;
		}

		const upstreamRes = upstreamConn.res;
		const onAbortStream = () => {
			upstreamConn?.req.destroy();
			upstreamRes.destroy();
		};
		if (abort.signal.aborted) {
			onAbortStream();
			return;
		}
		abort.signal.addEventListener("abort", onAbortStream, { once: true });

		try {
			const respHeaders = {};
			for (const [k, v] of Object.entries(upstreamRes.headers || {})) {
				if (v === undefined) continue;
				const lower = k.toLowerCase();
				if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) {
					continue;
				}
				respHeaders[k] = v;
			}
			if (!res.headersSent && !res.destroyed && !res.writableEnded) {
				res.writeHead(upstreamRes.statusCode || 502, respHeaders);
				res.flushHeaders?.();
			}
			for await (const chunk of upstreamRes) {
				if (abort.signal.aborted || res.closed || res.destroyed || res.writableEnded) break;
				await writeWithBackpressure(res, chunk);
			}
			if (
				!abort.signal.aborted &&
				!res.closed &&
				!res.destroyed &&
				!res.writableEnded &&
				!upstreamRes.complete
			) {
				throw new Error("Upstream stream truncated before completion");
			}
			if (!abort.signal.aborted && !res.writableEnded && !res.destroyed) {
				res.end();
			}
		} finally {
			abort.signal.removeEventListener("abort", onAbortStream);
			if (abort.signal.aborted) {
				onAbortStream();
			} else if (!upstreamRes.complete && !upstreamRes.destroyed) {
				upstreamRes.destroy();
			}
		}
	} catch (err) {
		if (!abort.signal.aborted && !res.destroyed && !res.writableEnded) {
			const msg = err?.message || String(err);
			console.error(`[bridge] router passthrough error: ${msg}`);
			if (!res.headersSent) {
				res.writeHead(502, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: { message: msg } }));
			} else {
				res.destroy(err instanceof Error ? err : new Error(msg));
			}
		}
	} finally {
		res.off("close", onResClose);
		res.off("error", onResError);
	}
}

// Point server.cjs's OMNIROUTE_BASE_URL at this shim's loopback HTTP listener so
// /v1/antigravity runs through the OpenAI translation pipeline (avoiding OmniRoute
// v3.8.51's passthrough empty-stream bug while keeping server.cjs + mitmAlias intact).
function startBridge() {
	const serverPath = path.join(packageDir, "src", "mitm", "server.cjs");
	const nodeModulesPath = path.join(packageDir, "node_modules");
	const mitmChild = spawn(process.execPath, [serverPath], {
		env: {
			...process.env,
			DATA_DIR: dataDir,
			MITM_LOCAL_PORT: String(mitmPort),
			MITM_IDLE_TIMEOUT_MS: String(mitmIdleTimeoutMs),
			MITM_CERT_MODE: "root-ca",
			OMNIROUTE_BASE_URL: `http://127.0.0.1:${proxyPort}`,
			ROUTER_API_KEY: routerApiKey,
			NODE_PATH: process.env.NODE_PATH
				? `${nodeModulesPath}:${process.env.NODE_PATH}`
				: nodeModulesPath,
			NODE_ENV: "production",
		},
		stdio: "inherit",
	});

	let shuttingDown = false;

	mitmChild.on("error", (err) => {
		if (!shuttingDown) {
			console.error(`[bridge] AgentBridge server.cjs spawn error: ${err?.message || err}`);
			process.exit(1);
		}
	});

	mitmChild.on("exit", (code, signal) => {
		if (!shuttingDown) {
			console.error(
				`[bridge] AgentBridge server.cjs exited (code=${code}, signal=${signal})`
			);
			process.exit(code || 1);
		}
	});

	const proxyServer = http.createServer((req, res) => {
		if (req.url === "/health") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					ok: true,
					proxyPort,
					mitmPort,
					omnirouteBaseUrl,
					omnirouteBaseUrls,
					dataDir,
				})
			);
			return;
		}
		if (
			req.method === "POST" &&
			(req.url === "/v1/antigravity" ||
				req.url?.startsWith("/v1/antigravity?") ||
				req.url?.startsWith("/v1/antigravity/") ||
				req.url?.startsWith("/v1/antigravity:"))
		) {
			void handleAntigravityTranslate(req, res).catch((err) => {
				console.error(`[bridge] unhandled translate error: ${err?.message || err}`);
				if (!res.headersSent && !res.destroyed && !res.writableEnded) {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: { message: "Internal bridge error" } }));
				} else if (!res.destroyed && !res.writableEnded) {
					res.end();
				}
			});
			return;
		}
		if (req.url?.startsWith("/v1/") || req.url?.startsWith("/api/")) {
			void handleRouterPassthrough(req, res).catch((err) => {
				console.error(`[bridge] unhandled passthrough error: ${err?.message || err}`);
				if (!res.headersSent && !res.destroyed && !res.writableEnded) {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: { message: "Internal bridge error" } }));
				} else if (!res.destroyed && !res.writableEnded) {
					res.end();
				}
			});
			return;
		}
		res.writeHead(405, { "Content-Type": "text/plain" });
		res.end("CONNECT proxy only\n");
	});

	proxyServer.timeout = 0;
	proxyServer.requestTimeout = 0;
	proxyServer.headersTimeout = Math.max(120000, idleTimeoutMs);
	proxyServer.keepAliveTimeout = Math.max(60000, idleTimeoutMs);

	proxyServer.on("error", (err) => {
		console.error(`[bridge] proxyServer error: ${err?.message || err}`);
		if (!mitmChild.killed) {
			mitmChild.kill("SIGTERM");
		}
		process.exit(1);
	});

	proxyServer.on("connect", (req, clientSocket, head) => {
		let destroyBoth = () => {
			clientSocket.destroy();
		};
		clientSocket.on("error", (err) => destroyBoth(err, true));
		const { host, port } = parseAuthority(req.url);
		if (!host || !port) {
			if (clientSocket.writable) {
				clientSocket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
			} else {
				clientSocket.destroy();
			}
			return;
		}

		const targetHosts = loadTargetHosts();
		const bypassPatterns = loadBypassPatterns();
		const decision = bypassShim.routeBypass(host, targetHosts, bypassPatterns);

		const destHost = decision === "target" && port === 443 ? "127.0.0.1" : host;
		const destPort = decision === "target" && port === 443 ? mitmPort : port;
		let tunnelEstablished = false;
		let tunnelTerminated = false;
		let clientClosed = false;
		let activeUpstreamSocket = null;
		let retryTimer = null;
		const isLocalMitm = destHost === "127.0.0.1" && destPort === mitmPort;
		const connectGuardMs = isLocalMitm ? connectTimeoutMs : Math.max(connectTimeoutMs, 15000);
		const connectDeadline = Date.now() + connectGuardMs;

		const clearConnectTimers = () => {
			clearTimeout(tunnelConnectTimer);
			if (retryTimer) {
				clearTimeout(retryTimer);
				retryTimer = null;
			}
		};

		destroyBoth = (err, fromClientError = false) => {
			if (tunnelTerminated) return;
			tunnelTerminated = true;
			clearConnectTimers();
			if (err && err.code !== "ECONNRESET" && err.code !== "EPIPE") {
				console.error(
					`[bridge] CONNECT ${host}:${port} -> ${destHost}:${destPort} error: ${err.message}`
				);
			}
			if (!fromClientError && !tunnelEstablished && !clientSocket.destroyed && clientSocket.writable) {
				clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
				clientSocket.once("finish", () => clientSocket.destroy());
				setTimeout(() => {
					if (!clientSocket.destroyed) clientSocket.destroy();
				}, 1000).unref?.();
			} else {
				clientSocket.destroy();
			}
			const upstream = activeUpstreamSocket;
			activeUpstreamSocket = null;
			upstream?.destroy();
		};

		const tunnelConnectTimer = setTimeout(() => {
			if (!tunnelEstablished) {
				const err = new Error(`CONNECT timeout to ${destHost}:${destPort}`);
				if (activeUpstreamSocket) {
					activeUpstreamSocket.destroy(err);
				} else {
					destroyBoth(err);
				}
			}
		}, connectGuardMs);
		tunnelConnectTimer.unref?.();

		const attemptUpstreamConnect = () => {
			if (tunnelEstablished || clientClosed || clientSocket.destroyed) return;
			const upstreamSocket = net.connect(destPort, destHost);
			activeUpstreamSocket = upstreamSocket;

			upstreamSocket.on("connect", () => {
				if (activeUpstreamSocket !== upstreamSocket) {
					upstreamSocket.destroy();
					return;
				}
				clearConnectTimers();
				if (clientClosed || clientSocket.destroyed || !clientSocket.writable) {
					upstreamSocket.destroy();
					return;
				}
				tunnelEstablished = true;
				upstreamSocket.setNoDelay(true);
				clientSocket.setNoDelay(true);
				clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				if (head && head.length > 0) {
					upstreamSocket.write(head);
				}
				upstreamSocket.pipe(clientSocket);
				clientSocket.pipe(upstreamSocket);

				const closeBoth = () => {
					clientSocket.destroy();
					upstreamSocket.destroy();
				};
				clientSocket.setTimeout(idleTimeoutMs, closeBoth);
				upstreamSocket.setTimeout(idleTimeoutMs, closeBoth);
			});

			upstreamSocket.on("error", (err) => {
				if (activeUpstreamSocket !== upstreamSocket) return;
				if (
					!tunnelEstablished &&
					!clientClosed &&
					!shuttingDown &&
					isLocalMitm &&
					err?.code === "ECONNREFUSED" &&
					Date.now() + 75 < connectDeadline
				) {
					activeUpstreamSocket = null;
					upstreamSocket.destroy();
					retryTimer = setTimeout(() => {
						retryTimer = null;
						attemptUpstreamConnect();
					}, 75);
					retryTimer.unref?.();
					return;
				}
				destroyBoth(err);
			});

			upstreamSocket.on("close", (hadError) => {
				if (activeUpstreamSocket !== upstreamSocket) return;
				activeUpstreamSocket = null;
				clearConnectTimers();
				if (tunnelTerminated) return;
				if (!tunnelEstablished || hadError) {
					clientSocket.destroy();
				} else if (!clientSocket.destroyed) {
					clientSocket.end();
					clientSocket.once("finish", () => clientSocket.destroy());
					setTimeout(() => {
						if (!clientSocket.destroyed) clientSocket.destroy();
					}, 1000).unref?.();
				}
			});
		};

		clientSocket.on("close", () => {
			clientClosed = true;
			clearConnectTimers();
			const upstream = activeUpstreamSocket;
			activeUpstreamSocket = null;
			upstream?.destroy();
		});

		attemptUpstreamConnect();
	});

	proxyServer.listen(proxyPort, "127.0.0.1", () => {
		console.log(
			`[bridge] HTTP CONNECT + /v1/antigravity shim listening on 127.0.0.1:${proxyPort} -> AgentBridge 127.0.0.1:${mitmPort} -> ${omnirouteBaseUrl}`
		);
	});

	function shutdown(signal) {
		if (shuttingDown) return;
		shuttingDown = true;
		proxyServer.close(() => {});
		proxyServer.closeAllConnections?.();
		if (!mitmChild.killed) {
			mitmChild.kill(signal);
		}
		setTimeout(() => process.exit(0), 1500).unref();
	}

	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));
}

if (!libOnly) {
	startBridge();
}

export {
	parsePositiveInt,
	parseNonNegativeInt,
	parseAuthority,
	resolveLocalRef,
	normalizeSchema,
	normalizeToolParameters,
	geminiMediaPartToOpenAIParts,
	convertToolChoice,
	convertCloudcodeToOpenAI,
	buildUsageMetadata,
	convertOpenAIChunkToCloudcode,
	convertOpenAINonStreamToCloudcode,
	normalizeCloudcodeError,
	openUpstreamRequest,
	handleAntigravityTranslate,
	handleRouterPassthrough,
};
