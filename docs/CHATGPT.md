# Connect ChatGPT

## Availability

OpenAI currently supports remote custom MCP servers on ChatGPT Business and Enterprise/Edu workspaces on the web. Workspace controls apply: on Business, only admins and owners can create and publish; on Enterprise/Edu, admins can grant creation permission to selected members. The feature is not a general personal-plan integration. See [OpenAI's current custom MCP guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## Setup

1. In the eligible ChatGPT workspace on the web, open **Plugins**.
2. Select **+ → Add custom MCP server**.
3. Name it **Fernando Alonso Memory** and enter this public HTTPS MCP URL:

   ```text
   https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp
   ```

4. Select OAuth when asked for authentication. ChatGPT completes the OAuth flow with this server; enter the owner password only on the server's consent page. If ChatGPT requests persistent access, the consent page shows a separate optional refresh-token permission. Never enter the REST `API_TOKEN`.
5. Review the discovered tools and start with `memory:read`. Approve `memory:write` only if you want create, update, and archive actions.
6. Review the MCP risk notice and create the connection. Workspace admins/owners publish it if required by the plan.
7. Start a new chat, invoke the app with `@`, and test `search_memories` first. Review every write action.

Custom MCP connections are web-only in current guidance. If **Add custom MCP server** is missing, check workspace plan, role and admin settings. OpenAI may ask for confirmation before write actions.

## Available tools

- `search_memories`, `get_memory` — read permission.
- `create_memory`, `update_memory`, `archive_memory` — write permission.
