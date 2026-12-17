# Remote MCP setup

## Endpoint and tools

The deployed production endpoint is `https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp`. Its OAuth KV namespace and required Worker secrets are configured. A live read-only OAuth PKCE flow and search have been verified.

The server exposes `search_memories`, `get_memory`, `create_memory`, `update_memory`, and `archive_memory` over Streamable HTTP. It has no permanent-delete operation.

## Authorization model

Clients use OAuth 2.1 authorization code flow with PKCE. The server supports OAuth metadata discovery and dynamic client registration. On authorization, the owner signs in with the separate `MCP_OWNER_PASSWORD` secret and consents to read access, optional write access, the registered client, and its redirect host.

The OAuth grants use `memory:read` and optional `memory:write`. If a client requests persistent access, the consent page separately offers optional `offline_access` for refresh tokens. Request only read access if the assistant should not modify memories. The REST `API_TOKEN` is stored only as a Worker secret and used by the MCP Worker to call the existing REST API. It must never be entered into an assistant's MCP setup.

## Deployment configuration (already completed)

The `OAUTH_KV` namespace is configured in `wrangler.mcp.jsonc`. The free plan currently allows 100,000 reads/day and 1,000 writes to different keys/day:

For future updates, deploy only the MCP Worker:

   ```powershell
   npx wrangler deploy --config wrangler.mcp.jsonc --env="" --secrets-file .wrangler/mcp-secrets.json
   ```

The existing secrets file is `.wrangler/mcp-secrets.json` and is ignored by Git. The generated owner password is stored separately at `.wrangler/mcp-owner-password.txt` for the owner to access locally. Never share either file.

The OAuth library needs KV for client registrations, authorization grants, authorization codes, refresh tokens, and token records. No D1 migration or new D1 database is needed. See [Cloudflare OAuth authorization](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/) and [KV current limits](https://developers.cloudflare.com/kv/platform/limits/).

## Local development

Run the existing REST Worker locally on port 8787 and MCP in Wrangler's `local` environment on port 8788. Copy the local `API_TOKEN` value into the ignored `.dev.vars.local` file, and set a separate local `MCP_OWNER_PASSWORD` there. The local MCP environment points at `http://127.0.0.1:8787`; it should not call production. Do not edit or replace the existing `.dev.vars` file as part of this setup.

The MCP endpoint uses loopback HTTP only for local testing. Production endpoints and OAuth redirects require HTTPS, except OAuth's standard loopback redirect handling.

## Privacy and operations

The consent page needs the owner password; connected assistants receive only OAuth tokens. Tool logs record operation names and outcomes, not IDs, arguments, memory text, API tokens, or OAuth tokens. Mutation audit records are written by the existing REST Worker.
