import { afterAll, describe, expect, it } from "vitest";
import worker from "../src/index";

const token = "test-secret-token";
const createdIds: string[] = [];
type Row = Record<string, unknown>;
class FakeStatement {
	values: unknown[] = [];
	constructor(readonly db: FakeD1, readonly sql: string) {}
	bind(...values: unknown[]): this { this.values = values; return this; }
	async first<T>(): Promise<T | null> { return (this.db.execute(this.sql, this.values)[0] as T | undefined) ?? null; }
	async all<T>(): Promise<{ results: T[] }> { return { results: this.db.execute(this.sql, this.values) as T[] }; }
	async run(): Promise<unknown> { this.db.execute(this.sql, this.values); return { success: true }; }
}
class FakeD1 {
	memories = new Map<string, Row>(); audit: Row[] = []; unavailable = false;
	prepare(sql: string): FakeStatement { return new FakeStatement(this, sql); }
	async batch(statements: FakeStatement[]): Promise<unknown[]> { return statements.map((statement) => this.execute(statement.sql, statement.values)); }
	execute(sql: string, v: unknown[]): Row[] {
		if (sql.includes("SELECT 1")) { if (this.unavailable) throw new Error("simulated database failure"); return [{ "1": 1 }]; }
		if (sql.includes("INSERT INTO memories")) { const [id, category, title, content, source, created_at, updated_at] = v as string[]; this.memories.set(id, { id, category, title, content, source, status: "active", created_at, updated_at }); return []; }
		if (sql.includes("INSERT INTO audit_log")) { const [id, memory_id, source, created_at] = v as string[]; const action = sql.match(/'((?:create|update|archive|delete))'/)?.[1] ?? ""; this.audit.push({ id, memory_id, action, source, created_at }); return []; }
		if (sql.startsWith("SELECT action FROM audit_log")) return this.audit.filter((item) => item.memory_id === v[0]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
		if (sql.includes("SELECT id, category, title, content, source, status, created_at, updated_at FROM memories WHERE id = ?")) { const row = this.memories.get(String(v[0])); return row ? [row] : []; }
		if (sql.includes("UPDATE memories SET status = 'archived'")) { const row = this.memories.get(String(v[1])); if (row) { row.status = "archived"; row.updated_at = v[0]; } return []; }
		if (sql.startsWith("UPDATE memories SET title")) { const [title, content, category, status, source, updated_at, id] = v as string[]; const row = this.memories.get(id); if (row) Object.assign(row, { title, content, category, status, source, updated_at }); return []; }
		if (sql.includes("FROM memories WHERE") && sql.startsWith("SELECT")) {
			const status = String(v[0]); let rows = [...this.memories.values()].filter((row) => row.status === status); let n = 1;
			if (sql.includes("category = ?")) rows = rows.filter((row) => row.category === v[n++]);
			if (sql.includes("instr(")) { const term = String(v[n++]).toLowerCase(); n++; rows = rows.filter((row) => `${row.title} ${row.content}`.toLowerCase().includes(term)); }
			const limit = Number(v[n++]); const offset = Number(v[n]); return rows.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(offset, offset + limit);
		}
		if (sql.startsWith("DELETE FROM audit_log")) { this.audit = this.audit.filter((row) => row.memory_id !== v[0]); return []; }
		if (sql.startsWith("DELETE FROM memories")) { this.memories.delete(String(v[0])); return []; }
		return [];
	}
}
const db = new FakeD1();
function request(path: string, init: RequestInit = {}): Request {
	const headers = new Headers(init.headers);
	if (init.body) headers.set("content-type", "application/json");
	if (init.method !== "OPTIONS") headers.set("authorization", `Bearer ${token}`);
	return new Request(`https://memory.test${path}`, { ...init, headers });
}
function testEnv() { return { DB: db as unknown as D1Database, API_TOKEN: token, CORS_ORIGINS: "https://app.example" }; }
async function call(path: string, init: RequestInit = {}): Promise<Response> {
	return worker.fetch(request(path, init), testEnv());
}
async function createMemory(title = `test-${crypto.randomUUID()}`): Promise<Record<string, unknown>> {
	const response = await call("/v1/memories", { method: "POST", body: JSON.stringify({ category: "knowledge", title, content: "A test memory body", source: "vitest" }) });
	expect(response.status).toBe(201);
	const memory = (await response.json() as { data: Record<string, unknown> }).data;
	createdIds.push(String(memory.id));
	return memory;
}
afterAll(async () => {
	for (const id of createdIds) { db.memories.delete(id); db.audit = db.audit.filter((row) => row.memory_id !== id); }
});

describe("shared memory API", () => {
	it("reports health without authentication and handles unavailable DB", async () => {
		const response = await worker.fetch(new Request("https://memory.test/health"), testEnv());
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok", database: "connected" });
		db.unavailable = true;
		const failed = await worker.fetch(new Request("https://memory.test/health"), testEnv());
		db.unavailable = false;
		expect(failed.status).toBe(503);
		expect(await failed.json()).toEqual({ status: "degraded", database: "unavailable" });
	});
	it("rejects missing and invalid bearer tokens", async () => {
		const missing = await worker.fetch(new Request("https://memory.test/v1/memories"), testEnv());
		const invalid = await worker.fetch(new Request("https://memory.test/v1/memories", { headers: { authorization: "Bearer wrong" } }), testEnv());
		expect(missing.status).toBe(401); expect(invalid.status).toBe(401);
		expect(await invalid.json()).toEqual({ error: { code: "unauthorized", message: "A valid bearer token is required." } });
	});
	it("rejects invalid payloads and oversized bodies", async () => {
		const invalid = await call("/v1/memories", { method: "POST", body: JSON.stringify({ category: "other", title: "x", content: "x", source: "test" }) });
		const huge = await call("/v1/memories", { method: "POST", body: JSON.stringify({ title: "x".repeat(17_000) }) });
		expect(invalid.status).toBe(400); expect(huge.status).toBe(413);
	});
	it("creates, retrieves, searches, filters, updates and archives with audit records", async () => {
		const memory = await createMemory(); const id = String(memory.id);
		expect(id).toMatch(/^[0-9a-f-]{36}$/i);
		expect(memory.status).toBe("active");
		expect((await call(`/v1/memories/${id}`)).status).toBe(200);
		const list = await call("/v1/memories?q=test%20memory&category=knowledge");
		expect((await list.json() as { data: Array<{ id: string }> }).data.some((item) => item.id === id)).toBe(true);
		const changed = await call(`/v1/memories/${id}`, { method: "PATCH", body: JSON.stringify({ title: "Updated title" }) });
		expect((await changed.json() as { data: { title: string } }).data.title).toBe("Updated title");
		const archived = await call(`/v1/memories/${id}/archive`, { method: "POST" });
		expect((await archived.json() as { data: { status: string } }).data.status).toBe("archived");
		const audit = db.audit.filter((row) => row.memory_id === id);
		expect(audit.map((row) => row.action)).toEqual(["create", "update", "archive"]);
	});
	it("validates query parameters, IDs, CORS, and consistent not-found errors", async () => {
		expect((await call("/v1/memories?limit=0")).status).toBe(400);
		expect((await call("/v1/memories/not-a-uuid")).status).toBe(400);
		const missing = await call(`/v1/memories/${crypto.randomUUID()}`);
		expect(missing.status).toBe(404); expect((await missing.json() as { error: { code: string } }).error.code).toBe("not_found");
		const cors = await worker.fetch(new Request("https://memory.test/v1/memories", { headers: { origin: "https://evil.example", authorization: `Bearer ${token}` } }), testEnv());
		expect(cors.headers.get("access-control-allow-origin")).toBeNull();
		const preflight = await worker.fetch(new Request("https://memory.test/v1/memories", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), testEnv());
		expect(preflight.status).toBe(403);
	});
});
