# Fernando Alonso shared memory

Cloudflare Workers REST API and a separate OAuth-protected remote MCP adapter for the existing D1-backed memory service.

## Services

- REST API Worker: `https://ai-shared-memory.kazem-texora-bot.workers.dev`
- MCP Worker: `https://fernando-alonso-mcp.kazem-texora-bot.workers.dev`
- Existing D1 database and schema remain owned by the REST API. MCP memory operations call the REST API and use its existing audit log.

The REST API implementation remains in `src/index.ts`. The MCP Worker entry point is `src/mcp.ts` and uses `wrangler.mcp.jsonc`. OAuth state is stored in a KV namespace; no new D1 migration is required. The MCP Worker requires its own server-side `API_TOKEN` secret and an `MCP_OWNER_PASSWORD` secret. Connected assistants receive OAuth tokens, never the REST API token.

## Local development

1. Install dependencies with `npm install`.
2. Start the REST API against local D1 in one terminal: `npm run dev -- --port 8787`.
3. Create `.dev.vars.local` (ignored by Git) with the local API's `API_TOKEN` and an `MCP_OWNER_PASSWORD`. Use values privately on your PC; do not commit them or paste them into chat.
4. Start MCP in the `local` Wrangler environment, which targets the local REST API: `npm run dev:mcp`.
5. Run `npm test`, `npm run typecheck`, and `npm run test:typecheck`.

Local MCP endpoint: `http://127.0.0.1:8788/mcp`. Use MCP Inspector to test it; OAuth can be exercised locally with a loopback redirect URI.

## REST API

All `/v1/memories` routes require `Authorization: Bearer <API_TOKEN>`.

- `GET /health`
- `GET /v1/memories?q=...&category=...&status=...&limit=...&offset=...`
- `GET /v1/memories/:id`
- `POST /v1/memories` with `{ "category", "title", "content", "source" }`
- `PATCH /v1/memories/:id` with one or more of `title`, `content`, `category`, or `status`
- `POST /v1/memories/:id/archive`

No permanent-delete route is available.

## MCP tools

- `search_memories` and `get_memory` require `memory:read`.
- `create_memory`, `update_memory`, and `archive_memory` require `memory:write`.
- OAuth authorization always requires `memory:read`; write permission is separately optional.
- Mutations use the REST API, which records `create`, `update`, and `archive` in the existing D1 audit log. Worker operation logs include only tool names and success/failure, never memory arguments or contents.

## Tests

`npm test` runs REST API tests and MCP client/server protocol tests. `npm run typecheck` checks Worker source and bindings; `npm run test:typecheck` checks test code. The MCP tests exercise tool schemas, scope enforcement, all five tools, REST route mapping, generic failure handling, and missing/invalid bearer rejection. The REST API unit tests use a fake D1 implementation; run the local D1 check described in `docs/ARCHITECTURE.md` before deployment.

## Assistant setup

Read [MCP setup](docs/MCP_SETUP.md), then the relevant [ChatGPT](docs/CHATGPT.md), [Claude](docs/CLAUDE.md), or [Gemini](docs/GEMINI.md) guide. Gemini custom-app eligibility is account-limited; the guide explains the current restriction.

## Deployment

The MCP Worker is deployed at the URL above. For future updates, deploy only it with `npx wrangler deploy --config wrangler.mcp.jsonc --env="" --secrets-file .wrangler/mcp-secrets.json`. This uses the existing Cloudflare account, OAuth KV namespace, and MCP secrets. It references the existing REST Worker and does not declare a D1 database. Never deploy with `wrangler.jsonc` when you intend to change only the MCP Worker.

## Git safety

`.dev.vars`, `.dev.vars.*`, `.wrangler/`, `.env*`, dependency folders, and credential/key files are ignored. Review `git status --ignored` and the secret scan before creating a commit or pushing to a private GitHub repository.
