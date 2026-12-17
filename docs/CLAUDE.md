# Connect Claude

## Supported remote MCP route

Anthropic documents remote MCP server connections from the Claude Messages API through its MCP Connector beta. It supports HTTPS Streamable HTTP (and SSE), OAuth bearer tokens, and tool allow/deny lists. Its current documented flow expects the API caller to obtain and refresh the OAuth token, then pass it as `authorization_token`. The feature is subject to Anthropic API beta availability and API billing. [Anthropic MCP Connector documentation](https://docs.anthropic.com/en/docs/agents-and-tools/mcp-connector)

The MCP Worker must be deployed first. Use:

```text
https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp
```

## Claude Messages API setup

1. Configure your own server-side application to complete OAuth authorization-code + PKCE with the MCP server and retain/refresh the resulting MCP access token securely.
2. Send a Messages API request with an MCP server entry and MCP toolset. Enable only the required tools and scopes. The example below is schematic; the token is a runtime value held server-side, never a literal committed into code.

```json
{
  "mcp_servers": [
    {
      "type": "url",
      "url": "https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp",
      "name": "fernando-memory",
      "authorization_token": "<server-side OAuth access token>"
    }
  ],
  "tools": [
    {
      "type": "mcp_toolset",
      "mcp_server_name": "fernando-memory",
      "default_config": { "enabled": false },
      "configs": {
        "search_memories": { "enabled": true },
        "get_memory": { "enabled": true }
      }
    }
  ]
}
```

Add `create_memory`, `update_memory`, and `archive_memory` to the allowlist only if the OAuth grant includes `memory:write`. Anthropic's connector beta currently supports tool calls rather than every MCP feature (such as resources/prompts), which matches this adapter's tool-only design.

## Claude Code or Claude app UI

Remote MCP support can vary by Claude client and account. Claude Code or a Claude app's custom-connector UI must support remote Streamable HTTP and OAuth for this server; verify in that client's current settings/help. The Messages API route above is the documented fallback. Do not use the REST API token as the MCP authorization token.
