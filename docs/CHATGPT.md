# Connect ChatGPT

## Current status

ChatGPT supports remote custom MCP connections on the web for eligible ChatGPT Business and Enterprise/Edu workspaces. Workspace settings and admin permissions govern who can create, test, publish, and use a custom connection. The current OpenAI help guide also describes OAuth and refresh-token requirements. Confirm the feature is enabled for the account before setup. [OpenAI custom MCP connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

The MCP Worker must be deployed first. The target URL is:

```text
https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp
```

## Setup

1. In ChatGPT web, open **Settings → Apps** (workspace admins may manage custom apps under workspace settings).
2. Choose to add a custom MCP server/connection and enter the MCP URL above.
3. Select OAuth if prompted. Complete the authorization page and confirm the registered client name and redirect host.
4. Grant `memory:read`. Grant `memory:write` only if you want ChatGPT to create, update, or archive memories.
5. Start a new chat, select or mention the app, and test `search_memories` before enabling writes.

ChatGPT may ask for confirmation before write operations. Custom MCP connections are web-only in the current help guidance; workspace plan and admin controls apply. Do not paste the REST API token or owner password into ChatGPT settings.

## Expected tools

- Search/list and read by UUID.
- Create a memory.
- Update title, content, category, or status.
- Archive a memory without permanent deletion.

## Troubleshooting

- If the custom MCP option is absent, check the ChatGPT plan, workspace policy, and admin permissions.
- If OAuth asks to reconnect repeatedly, make sure OAuth discovery advertises and issues refresh tokens; OpenAI documents `offline_access` as the usual scope.
- If the connection lists tools but calls fail, check the MCP Worker's health route and Cloudflare logs. Logs do not contain memory content or bearer tokens.
