import { OAuthProvider, AuthorizationError, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env as workerEnv } from "cloudflare:workers";
import { z } from "zod";

const SCOPES = ["memory:read", "memory:write", "offline_access"] as const;
const SOURCE = "fernando-alonso-mcp";
const MAX_AUTH_BODY = 8 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ProviderEnv = McpEnv & { OAUTH_PROVIDER: OAuthHelpers };

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
interface MemoryApiConfig { API_TOKEN: string; MEMORY_API_URL: string }
type Category = "profile" | "projects" | "preferences" | "knowledge";
type Status = "active" | "archived";

export class MemoryApiClient {
	constructor(private readonly env: MemoryApiConfig, private readonly fetcher: ApiFetch = fetch) {}

	async request(path: string, init: RequestInit = {}): Promise<unknown> {
		const response = await this.fetcher(new URL(path, this.env.MEMORY_API_URL), {
			...init,
			headers: {
				accept: "application/json",
				authorization: `Bearer ${this.env.API_TOKEN}`,
				...(init.body ? { "content-type": "application/json" } : {}),
				...init.headers,
			},
		});
		if (!response.ok) {
			if (response.status === 404) throw new MemoryApiError(404, "Memory not found.");
			if (response.status === 400 || response.status === 413) throw new MemoryApiError(response.status, "The memory API rejected the request.");
			throw new MemoryApiError(response.status, "The memory service is temporarily unavailable.");
		}
		return response.json();
	}
}

export class MemoryApiError extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

function isAllowed(scopes: readonly string[] | undefined, needed: string): boolean {
	return scopes?.includes(needed) ?? false;
}

function registerMemoryTools(server: McpServer, api: MemoryApiClient, testScopes: () => readonly string[]): void {
	const log = (operation: string, outcome: "success" | "failure"): void => {
		// Keep tool logs to operation names and outcomes. Never log arguments or API responses.
		console.info(JSON.stringify({ event: "memory_operation", operation, outcome }));
	};
	const execute = async (operation: string, permission: string, scopes: readonly string[] | undefined, action: () => Promise<unknown>) => {
		if (!isAllowed(scopes, permission)) {
			log(operation, "failure");
			return { isError: true, content: [{ type: "text" as const, text: `This operation requires the ${permission} permission.` }] };
		}
		try {
			const data = await action();
			log(operation, "success");
			return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
		} catch (error) {
			log(operation, "failure");
			const message = error instanceof MemoryApiError ? error.message : "The memory service is temporarily unavailable.";
			return { isError: true, content: [{ type: "text" as const, text: message }] };
		}
	};

	server.registerTool("search_memories", {
		description: "Search shared memories by text, category and status. Results default to active memories.",
		inputSchema: {
			q: z.string().max(200).optional(),
			category: z.enum(["profile", "projects", "preferences", "knowledge"]).optional(),
			status: z.enum(["active", "archived"]).optional(),
			limit: z.number().int().min(1).max(50).optional(),
			offset: z.number().int().min(0).max(1_000_000).optional(),
		},
	}, async ({ q, category, status, limit, offset }, context) => execute("search_memories", "memory:read", context.http?.authInfo?.scopes ?? testScopes(), async () => {
		const params = new URLSearchParams();
		if (q !== undefined) params.set("q", q);
		if (category !== undefined) params.set("category", category);
		if (status !== undefined) params.set("status", status);
		params.set("limit", String(limit ?? 20));
		params.set("offset", String(offset ?? 0));
		return api.request(`/v1/memories?${params}`);
	}));

	server.registerTool("get_memory", {
		description: "Retrieve one shared memory by UUID.",
		inputSchema: { id: z.string().regex(UUID) },
	}, async ({ id }, context) => execute("get_memory", "memory:read", context.http?.authInfo?.scopes ?? testScopes(), () => api.request(`/v1/memories/${encodeURIComponent(id)}`)));

	server.registerTool("create_memory", {
		description: "Create an active shared memory. Use only information that should persist across assistants.",
		inputSchema: {
			category: z.enum(["profile", "projects", "preferences", "knowledge"]),
			title: z.string().trim().min(1).max(200),
			content: z.string().trim().min(1).max(20_000),
		},
	}, async ({ category, title, content }, context) => execute("create_memory", "memory:write", context.http?.authInfo?.scopes ?? testScopes(), () => api.request("/v1/memories", {
		method: "POST",
		body: JSON.stringify({ category: category as Category, title, content, source: SOURCE }),
	})));

	server.registerTool("update_memory", {
		description: "Update a shared memory's title, content, category, or status.",
		inputSchema: {
			id: z.string().regex(UUID),
			title: z.string().trim().min(1).max(200).optional(),
			content: z.string().trim().min(1).max(20_000).optional(),
			category: z.enum(["profile", "projects", "preferences", "knowledge"]).optional(),
			status: z.enum(["active", "archived"]).optional(),
		},
	}, async ({ id, title, content, category, status }, context) => {
		if ([title, content, category, status].every((field) => field === undefined)) {
			return { isError: true, content: [{ type: "text" as const, text: "Provide at least one field to update." }] };
		}
		return execute("update_memory", "memory:write", context.http?.authInfo?.scopes ?? testScopes(), () => api.request(`/v1/memories/${encodeURIComponent(id)}`, {
			method: "PATCH",
			body: JSON.stringify({ title, content, category, status }),
		}));
	});

	server.registerTool("archive_memory", {
		description: "Archive a shared memory without permanently deleting it.",
		inputSchema: { id: z.string().regex(UUID) },
	}, async ({ id }, context) => execute("archive_memory", "memory:write", context.http?.authInfo?.scopes ?? testScopes(), () => api.request(`/v1/memories/${encodeURIComponent(id)}/archive`, { method: "POST" })));
}

export function createMemoryServer(api: MemoryApiClient, testScopes: () => readonly string[] = () => []): McpServer {
	const server = new McpServer({ name: "fernando-alonso-memory", version: "1.0.0" });
	registerMemoryTools(server, api, testScopes);
	return server;
}

const mcpHandler = createMcpHandler(() => createMemoryServer(new MemoryApiClient(workerEnv as unknown as McpEnv)), { legacy: "stateless" });

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export function loginAndConsentPage(clientName: string, redirectHost: string, handle: string, scopes: string[], loopback: boolean): string {
	const read = scopes.includes("memory:read") ? '<label><input type="checkbox" name="scope" value="memory:read" checked> Read/search memory</label>' : "";
	const write = scopes.includes("memory:write") ? '<label><input type="checkbox" name="scope" value="memory:write"> Create, update, and archive memory</label>' : "";
	const offline = scopes.includes("offline_access") ? '<label><input type="checkbox" name="scope" value="offline_access"> Allow this client to stay connected using refresh tokens</label>' : "";
	const localWarning = loopback ? "<p><strong>This redirects to a local application. Continue only if you just started this authorization.</strong></p>" : "";
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="referrer" content="no-referrer"><title>Authorize memory access</title><h1>Authorize ${escapeHtml(clientName)}</h1><p>This client will receive access to your shared memory service. Redirect destination: <strong>${escapeHtml(redirectHost)}</strong>.</p>${localWarning}<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escapeHtml(handle)}"><label>Owner password <input type="password" name="owner_password" autocomplete="current-password" required></label><fieldset><legend>Permissions</legend>${read}${write}${offline}</fieldset><button name="decision" value="approve">Approve</button><button name="decision" value="deny">Deny</button></form></html>`;
}

function constantTimeEqual(leftText: string, rightText: string): boolean {
	const encoder = new TextEncoder();
	const left = encoder.encode(leftText); const right = encoder.encode(rightText);
	let difference = left.length ^ right.length;
	for (let i = 0; i < Math.max(left.length, right.length); i++) difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
	return difference === 0;
}

async function checkOwnerAttempt(request: Request, env: McpEnv, successful: boolean): Promise<boolean> {
	const remoteAddress = request.headers.get("cf-connecting-ip") ?? "unknown-client";
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(remoteAddress));
	const key = `owner-login:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
	const rawCount = await env.OAUTH_KV.get(key);
	const parsedCount = Number(rawCount ?? "0");
	const current = Number.isSafeInteger(parsedCount) && parsedCount >= 0 ? parsedCount : 0;
	if (current >= 8) return false;
	if (successful) await env.OAUTH_KV.delete(key);
	else await env.OAUTH_KV.put(key, String(current + 1), { expirationTtl: 900 });
	return true;
}

async function readLimitedText(request: Request, maxBytes: number): Promise<string> {
	const reader = request.body?.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	if (reader) {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > maxBytes) {
				await reader.cancel();
				throw new RangeError("body_too_large");
			}
			chunks.push(value);
		}
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
	return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

async function authorizationHandler(request: Request, env: ProviderEnv): Promise<Response> {
	const oauth = env.OAUTH_PROVIDER;
	if (new URL(request.url).pathname !== "/authorize") return Response.json({ error: { code: "not_found", message: "Route not found." } }, { status: 404 });
	if (request.method === "GET") {
		try {
			const authorization = await oauth.parseAuthRequest(request);
			const details = await oauth.describeConsent(authorization);
			const consent = await oauth.beginConsent(authorization);
			consent.headers.set("content-type", "text/html; charset=utf-8");
			consent.headers.set("cache-control", "no-store");
			if (details.clientDomain) details.clientName = `${details.clientName} (${details.clientDomain})`;
			return new Response(loginAndConsentPage(details.clientName, details.redirectHost, consent.handle, details.scope, details.redirectIsLoopback), { headers: consent.headers });
		} catch (error) {
			if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
			if (error instanceof AuthorizationError) return Response.json({ error: { code: "invalid_authorization_request", message: "This authorization request could not be verified." } }, { status: 400 });
			return Response.json({ error: { code: "authorization_unavailable", message: "Authorization is temporarily unavailable." } }, { status: 503 });
		}
	}
	if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
	const length = Number(request.headers.get("content-length") ?? 0);
	if (length > MAX_AUTH_BODY) return Response.json({ error: { code: "body_too_large", message: "Request is too large." } }, { status: 413 });
	if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) return Response.json({ error: { code: "invalid_request", message: "Authorization form must use URL encoding." } }, { status: 400 });
	let form: URLSearchParams;
	try {
		form = new URLSearchParams(await readLimitedText(request, MAX_AUTH_BODY));
	} catch (error) {
		if (error instanceof RangeError) return Response.json({ error: { code: "body_too_large", message: "Request is too large." } }, { status: 413 });
		return Response.json({ error: { code: "invalid_request", message: "Invalid authorization form." } }, { status: 400 });
	}
	const configuredPassword = env.MCP_OWNER_PASSWORD ?? "";
	const passwordMatches = configuredPassword.length >= 32 && constantTimeEqual(form.get("owner_password") ?? "", configuredPassword);
	try {
		if (!await checkOwnerAttempt(request, env, passwordMatches)) return Response.json({ error: { code: "access_denied", message: "Owner authentication failed or temporarily limited." } }, { status: 429, headers: { "cache-control": "no-store", "retry-after": "900" } });
	} catch {
		return Response.json({ error: { code: "authorization_unavailable", message: "Authorization is temporarily unavailable." } }, { status: 503 });
	}
	if (!passwordMatches) {
		return Response.json({ error: { code: "access_denied", message: "Owner authentication failed." } }, { status: 401, headers: { "cache-control": "no-store" } });
	}
	try {
		const handle = form.get("handle") ?? "";
		if (form.get("decision") !== "approve") {
			const denied = await oauth.denyConsent(request, handle);
			return new Response(null, { status: 302, headers: denied.headers });
		}
		const requested = form.getAll("scope").filter((scope) => (SCOPES as readonly string[]).includes(scope));
		if (!requested.includes("memory:read")) return Response.json({ error: { code: "read_scope_required", message: "Read permission is required." } }, { status: 400 });
		const approved = await oauth.approveConsent(request, handle, { scope: requested });
		const { redirectTo } = await oauth.completeAuthorization({
			request: approved.request,
			userId: "fernando-alonso-owner",
			metadata: {},
			scope: requested,
			props: { userId: "fernando-alonso-owner" },
		});
		approved.headers.set("Location", redirectTo);
		return new Response(null, { status: 302, headers: approved.headers });
	} catch (error) {
		if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
		if (error instanceof AuthorizationError) return Response.json({ error: { code: "invalid_authorization_request", message: "This authorization request expired or could not be verified." } }, { status: 400 });
		return Response.json({ error: { code: "authorization_unavailable", message: "Authorization is temporarily unavailable." } }, { status: 503 });
	}
}

const provider = new OAuthProvider<McpEnv>({
	authorizeEndpoint: "/authorize",
	tokenEndpoint: "/oauth/token",
	clientRegistrationEndpoint: "/oauth/register",
	apiRoute: "/mcp",
	apiHandler: { fetch: (request, _env, ctx) => mcpHandler(request, workerEnv as unknown as McpEnv, ctx) },
	defaultHandler: { fetch: (request, env) => authorizationHandler(request, env as ProviderEnv) },
	resourceMetadata: { resource: (workerEnv as unknown as McpEnv).MCP_RESOURCE, resource_name: "Fernando Alonso Shared Memory" },
	requiredScopes: ["memory:read"],
	scopesSupported: [...SCOPES],
	accessTokenTTL: 3600,
	refreshTokenTTL: 30 * 24 * 60 * 60,
	disallowPublicClientRegistration: false,
	onError: ({ code, status, internal }) => {
		// Error telemetry is deliberately limited to protocol code/status/category; never include request bodies or tokens.
		console.warn(JSON.stringify({ event: "oauth_error", code, status, category: internal.category, reason: internal.reason }));
	},
});

export default {
	async fetch(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
		if (new URL(request.url).pathname === "/health" && request.method === "GET") {
			return Response.json({ status: "ok", service: "fernando-alonso-mcp" }, { headers: { "cache-control": "no-store" } });
		}
		return provider.fetch(request, env, ctx);
	},
} satisfies ExportedHandler<McpEnv>;
