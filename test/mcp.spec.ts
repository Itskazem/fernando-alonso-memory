import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { env as bindings } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import mcpWorker, { createMemoryServer, loginAndConsentPage, MemoryApiClient } from "../src/mcp";

const API_TOKEN_FOR_TEST = "production-api-token-must-never-leak";
const MEMORY_BODY_FOR_TEST = "private memory contents must never enter logs";
const memoryId = "123e4567-e89b-42d3-a456-426614174000";

function fakeMemoryApi() {
	const rows = new Map<string, Record<string, unknown>>();
	const audits: Array<{ action: string; id: string }> = [];
	const requests: Array<{ path: string; method: string; authorization: string | null }> = [];
	let shouldFail = false;
	const fetcher: typeof fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		const method = init?.method ?? (input instanceof Request ? input.method : "GET");
		requests.push({ path: `${url.pathname}${url.search}`, method, authorization: new Headers(init?.headers).get("authorization") });
		if (shouldFail) return Response.json({ error: { message: API_TOKEN_FOR_TEST } }, { status: 500 });
		if (url.pathname === "/v1/memories" && method === "GET") return Response.json({ data: [...rows.values()], pagination: { limit: Number(url.searchParams.get("limit")), offset: Number(url.searchParams.get("offset")) } });
		if (url.pathname === "/v1/memories" && method === "POST") {
			const body = JSON.parse(String(init?.body)) as Record<string, string>;
			const id = crypto.randomUUID(); const now = new Date().toISOString();
			const memory = { id, ...body, status: "active", created_at: now, updated_at: now };
			rows.set(id, memory); audits.push({ action: "create", id });
			return Response.json({ data: memory }, { status: 201 });
		}
		const match = url.pathname.match(/^\/v1\/memories\/([0-9a-f-]+)(\/archive)?$/i);
		if (!match) return Response.json({ error: { code: "not_found" } }, { status: 404 });
		const [, id, archive] = match; const current = rows.get(id);
		if (!current) return Response.json({ error: { code: "not_found" } }, { status: 404 });
		if (method === "GET") return Response.json({ data: current });
		if (method === "PATCH") {
			Object.assign(current, JSON.parse(String(init?.body)), { updated_at: new Date().toISOString() });
			audits.push({ action: "update", id }); return Response.json({ data: current });
		}
		if (method === "POST" && archive) {
			current.status = "archived"; current.updated_at = new Date().toISOString();
			audits.push({ action: "archive", id }); return Response.json({ data: current });
		}
		return Response.json({ error: { code: "not_found" } }, { status: 404 });
	};
	return {
		client: new MemoryApiClient({ API_TOKEN: API_TOKEN_FOR_TEST, MEMORY_API_URL: "https://memory.test" }, fetcher),
		rows, audits, requests,
		fail: () => { shouldFail = true; },
	};
}

async function withMcp(scopes: string[], test: (client: Client, state: ReturnType<typeof fakeMemoryApi>) => Promise<void>): Promise<void> {
	const state = fakeMemoryApi();
	const server = createMemoryServer(state.client, () => scopes);
	const client = new Client({ name: "mcp-test-client", version: "1.0.0" });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	try { await test(client, state); }
	finally { await Promise.all([client.close(), server.close()]); }
}

afterEach(() => vi.restoreAllMocks());

describe("MCP HTTP authentication", () => {
	it("keeps health public but rejects absent and invalid OAuth bearer tokens", async () => {
		const context = { waitUntil: (_promise: Promise<unknown>) => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
		const env = bindings as unknown as McpEnv;
		const health = await mcpWorker.fetch(new Request("https://mcp.test/health"), env, context);
		expect(health.status).toBe(200);
		const authorizationHeaders: Array<Record<string, string>> = [{}, { authorization: "Bearer invalid-test-access-token" }];
		for (const headers of authorizationHeaders) {
			const response = await mcpWorker.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } }) }), env, context);
			expect(response.status).toBe(401);
			const text = await response.text();
			expect(text).not.toContain(API_TOKEN_FOR_TEST);
			expect(text).not.toContain("invalid-test-access-token");
		}
	});
});

describe("OAuth consent permissions", () => {
	it("shows long-lived access as an explicit optional permission", () => {
		const page = loginAndConsentPage("ChatGPT", "chatgpt.com", "safe-handle", ["memory:read", "offline_access"], false);
		expect(page).toContain('value="offline_access"> Allow this client to stay connected using refresh tokens');
		expect(page).not.toContain('value="memory:write"');
	});
});
describe("Fernando Alonso remote MCP tools", () => {
	it("registers the five intended tools and restricts reads/writes by OAuth scopes", async () => {
		await withMcp(["memory:read"], async (client) => {
			const tools = await client.listTools();
			expect(tools.tools.map((tool) => tool.name).sort()).toEqual(["archive_memory", "create_memory", "get_memory", "search_memories", "update_memory"]);
			const denied = await client.callTool({ name: "create_memory", arguments: { category: "knowledge", title: "title", content: "content" } });
			expect(denied.isError).toBe(true);
			expect(JSON.stringify(denied)).toContain("memory:write");
		});
	});

	it("searches, reads, creates, updates and archives using the existing REST routes", async () => {
		await withMcp(["memory:read", "memory:write"], async (client, state) => {
			const search = await client.callTool({ name: "search_memories", arguments: { q: "briefing", category: "knowledge", limit: 4, offset: 2 } });
			expect(search.isError).toBeFalsy();
			expect(state.requests[0]?.path).toContain("q=briefing");
			const created = await client.callTool({ name: "create_memory", arguments: { category: "knowledge", title: "Briefing preference", content: MEMORY_BODY_FOR_TEST } });
			const createdText = created.content[0]?.type === "text" ? created.content[0].text : "{}";
			const createdValue = JSON.parse(createdText) as { data: { id: string; status: string; source: string } };
			expect(createdValue.data.status).toBe("active");
			expect(createdValue.data.source).toBe("fernando-alonso-mcp");
			const id = createdValue.data.id;
			const got = await client.callTool({ name: "get_memory", arguments: { id } });
			expect(JSON.stringify(got)).toContain(MEMORY_BODY_FOR_TEST);
			const updated = await client.callTool({ name: "update_memory", arguments: { id, title: "Updated preference" } });
			expect(JSON.stringify(updated)).toContain("Updated preference");
			const archived = await client.callTool({ name: "archive_memory", arguments: { id } });
			expect(JSON.stringify(archived)).toContain("archived");
			expect(state.audits.map((audit) => audit.action)).toEqual(["create", "update", "archive"]);
			expect(state.requests.every((entry) => entry.authorization === `Bearer ${API_TOKEN_FOR_TEST}`)).toBe(true);
		});
	});

	it("rejects invalid inputs and empty updates before calling the REST API", async () => {
		await withMcp(["memory:read", "memory:write"], async (client, state) => {
			const invalid = await client.callTool({ name: "get_memory", arguments: { id: "not-a-uuid" } });
			expect(invalid.isError).toBe(true);
			const empty = await client.callTool({ name: "update_memory", arguments: { id: memoryId } });
			expect(empty.isError).toBe(true);
			expect(state.requests).toHaveLength(0);
		});
	});

	it("uses generic errors and never logs credentials, memory contents or upstream error bodies", async () => {
		const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
		await withMcp(["memory:read"], async (client, state) => {
			state.fail();
			const failed = await client.callTool({ name: "search_memories", arguments: {} });
			expect(failed.isError).toBe(true);
			expect(JSON.stringify(failed)).not.toContain(API_TOKEN_FOR_TEST);
			expect(JSON.stringify(failed)).not.toContain(MEMORY_BODY_FOR_TEST);
			expect(info.mock.calls.flat().join(" ")).not.toContain(API_TOKEN_FOR_TEST);
			expect(info.mock.calls.flat().join(" ")).not.toContain(MEMORY_BODY_FOR_TEST);
		});
	});
});
