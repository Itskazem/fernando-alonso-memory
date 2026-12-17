type Category = "profile" | "projects" | "preferences" | "knowledge";
type Status = "active" | "archived";
interface Memory { id: string; category: Category; title: string; content: string; source: string; status: Status; created_at: string; updated_at: string }
interface Env { DB: D1Database; API_TOKEN: string; CORS_ORIGINS?: string }

const categories: readonly Category[] = ["profile", "projects", "preferences", "knowledge"];
const statuses: readonly Status[] = ["active", "archived"];
const MAX_BODY_BYTES = 16 * 1024;
const MAX_TEXT = 20_000;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class ApiError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
function json(data: unknown, status = 200, extra: HeadersInit = {}): Response {
	return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
}
function allowedOrigins(env: Env): Set<string> { return new Set((env.CORS_ORIGINS ?? "").split(",").map((value) => value.trim()).filter(Boolean)); }
function corsHeaders(request: Request, env: Env): HeadersInit {
	const origin = request.headers.get("origin");
	if (!origin || !allowedOrigins(env).has(origin)) return {};
	return { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "Authorization, Content-Type", "access-control-max-age": "86400", vary: "Origin" };
}
function authenticate(request: Request, env: Env): void {
	const token = env.API_TOKEN;
	const header = request.headers.get("authorization");
	if (!token || !header?.startsWith("Bearer ") || !constantTimeEqual(header.slice(7), token)) throw new ApiError(401, "unauthorized", "A valid bearer token is required.");
}
function constantTimeEqual(a: string, b: string): boolean {
	const encoder = new TextEncoder(); const left = encoder.encode(a); const right = encoder.encode(b);
	let diff = left.length ^ right.length;
	for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
	return diff === 0;
}
async function readBody(request: Request): Promise<Record<string, unknown>> {
	const length = Number(request.headers.get("content-length") ?? 0);
	if (length > MAX_BODY_BYTES) throw new ApiError(413, "body_too_large", "Request body exceeds 16 KiB.");
	const reader = request.body?.getReader();
	const chunks: Uint8Array[] = []; let size = 0;
	if (reader) {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new ApiError(413, "body_too_large", "Request body exceeds 16 KiB."); }
			chunks.push(value);
		}
	}
	const bytes = new Uint8Array(size); let offset = 0;
	for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
	let value: unknown;
	try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes)); } catch { throw new ApiError(400, "invalid_json", "Request body must be valid UTF-8 JSON."); }
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "invalid_body", "Request body must be a JSON object.");
	return value as Record<string, unknown>;
}
function textField(value: unknown, name: string, max = MAX_TEXT): string {
	if (typeof value !== "string" || !value.trim() || value.length > max) throw new ApiError(400, "invalid_field", `${name} must be a non-empty string of at most ${max} characters.`);
	return value.trim();
}
function enumValue<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
	if (typeof value !== "string" || !allowed.includes(value as T)) throw new ApiError(400, "invalid_field", `${name} must be one of: ${allowed.join(", ")}.`);
	return value as T;
}
function validateId(id: string): string { if (!ID_PATTERN.test(id)) throw new ApiError(400, "invalid_id", "Memory ID must be a UUID."); return id; }
function validateQuery(url: URL): { search: string; category?: Category; status: Status; limit: number; offset: number } {
	const allowed = new Set(["q", "category", "status", "limit", "offset"]);
	for (const key of url.searchParams.keys()) if (!allowed.has(key)) throw new ApiError(400, "invalid_query", `Unsupported query parameter: ${key}.`);
	const get = (key: string): string | null => { const all = url.searchParams.getAll(key); if (all.length > 1) throw new ApiError(400, "invalid_query", `${key} may only be specified once.`); return all[0] ?? null; };
	const search = get("q") ?? "";
	if (search.length > 200) throw new ApiError(400, "invalid_query", "q must be at most 200 characters.");
	const category = get("category"); const status = get("status");
	const limit = Number(get("limit") ?? "50"); const offset = Number(get("offset") ?? "0");
	if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new ApiError(400, "invalid_query", "limit must be 1–100 and offset must be 0–1000000.");
	return { search, category: category === null ? undefined : enumValue(category, "category", categories), status: status === null ? "active" : enumValue(status, "status", statuses), limit, offset };
}
async function getMemory(env: Env, id: string): Promise<Memory> {
	const row = await env.DB.prepare("SELECT id, category, title, content, source, status, created_at, updated_at FROM memories WHERE id = ?").bind(id).first<Memory>();
	if (!row) throw new ApiError(404, "not_found", "Memory not found.");
	return row;
}
async function handle(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url); const path = url.pathname;
	if (request.method === "OPTIONS") {
		const origin = request.headers.get("origin");
		if (origin && !allowedOrigins(env).has(origin)) throw new ApiError(403, "origin_not_allowed", "Origin is not allowed.");
		return new Response(null, { status: 204, headers: corsHeaders(request, env) });
	}
	if (path === "/health" && request.method === "GET") {
		try { await env.DB.prepare("SELECT 1").first(); return json({ status: "ok", database: "connected" }); }
		catch { return json({ status: "degraded", database: "unavailable" }, 503); }
	}
	if (!path.startsWith("/v1/memories")) throw new ApiError(404, "not_found", "Route not found.");
	authenticate(request, env);
	if (path === "/v1/memories" && request.method === "GET") {
		const query = validateQuery(url); const clauses = ["status = ?"]; const values: (string | number)[] = [query.status];
		if (query.category) { clauses.push("category = ?"); values.push(query.category); }
		if (query.search) { clauses.push("(instr(lower(title), lower(?)) > 0 OR instr(lower(content), lower(?)) > 0)"); values.push(query.search, query.search); }
		const result = await env.DB.prepare(`SELECT id, category, title, content, source, status, created_at, updated_at FROM memories WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`).bind(...values, query.limit, query.offset).all<Memory>();
		return json({ data: result.results ?? [], pagination: { limit: query.limit, offset: query.offset } });
	}
	if (path === "/v1/memories" && request.method === "POST") {
		const body = await readBody(request); const keys = Object.keys(body);
		if (keys.some((key) => !["category", "title", "content", "source"].includes(key))) throw new ApiError(400, "invalid_field", "Only category, title, content, and source are accepted.");
		const category = enumValue(body.category, "category", categories);
		const title = textField(body.title, "title", 200); const content = textField(body.content, "content"); const source = textField(body.source, "source", 120);
		const id = crypto.randomUUID(); const now = new Date().toISOString();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO memories (id, category, title, content, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)").bind(id, category, title, content, source, now, now),
			env.DB.prepare("INSERT INTO audit_log (id, memory_id, action, source, created_at) VALUES (?, ?, 'create', ?, ?)").bind(crypto.randomUUID(), id, source, now),
		]);
		return json({ data: await getMemory(env, id) }, 201);
	}
	const route = path.match(/^\/v1\/memories\/([^/]+)(?:\/(archive))?$/);
	if (!route) throw new ApiError(404, "not_found", "Route not found.");
	let decodedId: string; try { decodedId = decodeURIComponent(route[1]); } catch { throw new ApiError(400, "invalid_id", "Memory ID must be a UUID."); }
	const id = validateId(decodedId);
	if (route[2] === "archive" && request.method === "POST") {
		const memory = await getMemory(env, id);
		if (memory.status !== "archived") {
			const now = new Date().toISOString();
			await env.DB.batch([
				env.DB.prepare("UPDATE memories SET status = 'archived', updated_at = ? WHERE id = ?").bind(now, id),
				env.DB.prepare("INSERT INTO audit_log (id, memory_id, action, source, created_at) VALUES (?, ?, 'archive', ?, ?)").bind(crypto.randomUUID(), id, memory.source, now),
			]);
		}
		return json({ data: await getMemory(env, id) });
	}
	if (route[2]) throw new ApiError(405, "method_not_allowed", "Method not allowed.");
	if (request.method === "GET") return json({ data: await getMemory(env, id) });
	if (request.method === "PATCH") {
		const body = await readBody(request); const keys = Object.keys(body);
		if (!keys.length || keys.some((key) => !["title", "content", "category", "status", "source"].includes(key))) throw new ApiError(400, "invalid_field", "Provide one or more supported fields: title, content, category, status, source.");
		const current = await getMemory(env, id); const updated: Memory = { ...current,
			title: body.title === undefined ? current.title : textField(body.title, "title", 200),
			content: body.content === undefined ? current.content : textField(body.content, "content"),
			category: body.category === undefined ? current.category : enumValue(body.category, "category", categories),
			status: body.status === undefined ? current.status : enumValue(body.status, "status", statuses),
			source: body.source === undefined ? current.source : textField(body.source, "source", 120), updated_at: new Date().toISOString() };
		await env.DB.batch([
			env.DB.prepare("UPDATE memories SET title = ?, content = ?, category = ?, status = ?, source = ?, updated_at = ? WHERE id = ?").bind(updated.title, updated.content, updated.category, updated.status, updated.source, updated.updated_at, id),
			env.DB.prepare("INSERT INTO audit_log (id, memory_id, action, source, created_at) VALUES (?, ?, 'update', ?, ?)").bind(crypto.randomUUID(), id, updated.source, updated.updated_at),
		]);
		return json({ data: await getMemory(env, id) });
	}
	throw new ApiError(405, "method_not_allowed", "Method not allowed.");
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const cors = corsHeaders(request, env);
		try { return await handle(request, env).then((response) => { for (const [key, value] of Object.entries(cors)) response.headers.set(key, value); return response; }); }
		catch (error) {
			if (error instanceof ApiError) return json({ error: { code: error.code, message: error.message } }, error.status, cors);
			return json({ error: { code: "internal_error", message: "An unexpected error occurred." } }, 500, cors);
		}
	},
} satisfies ExportedHandler<Env>;
