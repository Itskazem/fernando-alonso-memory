# Architecture

## Components and data flow

```mermaid
flowchart LR
  C[ChatGPT / Claude / Gemini client] -->|OAuth 2.1, PKCE| M[MCP Worker]
  M -->|Bearer API_TOKEN, server-to-server HTTPS| R[Existing REST Worker]
  R --> D[(Existing D1 memories + audit_log)]
  M --> K[(OAuth KV namespace)]
```

The MCP adapter is a separate Worker entry point (`src/mcp.ts`, config `wrangler.mcp.jsonc`). The existing REST Worker and its D1 schema remain unchanged. MCP tools call its HTTPS API, so the REST API stays the canonical validator and mutation audit logger.

## Authentication and authorization

- The MCP Worker is an OAuth 2.1 authorization server and protected MCP resource, built with Cloudflare's Workers OAuth Provider.
- OAuth uses PKCE, audience-bound access tokens, per-client consent, and refresh tokens. OAuth client registrations and grants are held in the `OAUTH_KV` binding.
- The `/authorize` screen requires a separate owner password stored only as `MCP_OWNER_PASSWORD`. It presents the client, its redirect host, and the requested permissions. A short-lived KV counter rate-limits incorrect owner-password attempts per connecting IP.
- Tokens receive `memory:read` and optionally `memory:write`. Every tool enforces the corresponding scope. Read access is required for all authorizations; writes can be withheld.
- `API_TOKEN` is a secret on the server. The MCP client never receives it. The existing REST API remains authenticated independently.

## Operations and logs

Search and get are read-only. Create, update, and archive call the existing REST endpoints, preserving its D1 audit entries. Permanent deletion is not exposed. MCP application logs contain only tool name and outcome; OAuth error logs contain protocol status/code and internal classification. Request bodies, tokens, and memory contents are not logged.

## Resources and costs

- Reuses the existing Workers account and REST API Worker.
- Requires one KV namespace for the OAuth Provider's short-lived codes, grants, tokens, client registrations, and rate-limit counters. It adds no D1 database and no D1 schema change. KV and Workers have free-plan quotas; usage beyond the account's plan limits can cost extra.
- The MCP Worker makes one HTTPS request to the REST API per tool call. D1 reads/writes happen only through the existing REST Worker.

## Deployment boundaries

The MCP Worker has a separate config and name. Deploy it only with `npx wrangler deploy --config wrangler.mcp.jsonc`; do not deploy with the REST API's `wrangler.jsonc` when targeting the adapter. The deployed production OAuth resource is `https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp`.

The OAuth KV namespace and Worker secrets are configured. Future MCP-only releases must use `npx wrangler deploy --config wrangler.mcp.jsonc --env="" --secrets-file .wrangler/mcp-secrets.json`. Do not run the REST migration commands for MCP: no D1 migration is used.

## Verification limits

Vitest covers the REST API with a fake D1 binding and exercises MCP tools through an in-memory MCP client/server transport. Separate HTTP authentication tests reject missing and invalid OAuth bearer tokens. Run `npm run test:d1` to exercise CRUD and audit behavior against Wrangler's isolated local D1 state; it does not access the remote database. A production read-only OAuth PKCE flow, optional refresh-token flow, write-scope denial, and REST-backed search have also been verified.
