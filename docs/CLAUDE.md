# Connect Claude

## Supported route and account limits

Anthropic documents remote MCP through its **Messages API MCP Connector beta**. This is a server-side API integration, not a direct custom connector in Claude.ai. The API caller must obtain and refresh the MCP OAuth token, then pass it as `authorization_token` on API requests. Only tool calls are supported, which matches this server. See [Anthropic's MCP Connector guide](https://docs.anthropic.com/en/docs/agents-and-tools/mcp-connector).

Claude.ai is for people age 18 and over. This project's account holder is under 18, so do not connect through Claude.ai or try to bypass that limit. Anthropic also states that developers serving minors through its API have additional requirements; an API integration is not an automatic workaround. See [Anthropic's policy overview](https://www.anthropic.com/policy).

## For an eligible API integration

After the responsible API account holder has confirmed eligibility, API access, beta availability and billing:

1. Build a server-side app that completes OAuth authorization-code + PKCE with the MCP server and stores/refreshes the OAuth access token securely.
2. Send Messages API requests with the MCP server URL and the server-side OAuth token. Allow only the memory tools you intend to use and keep `memory:write` disabled until needed.
3. Never put the REST `API_TOKEN` in Claude or client code. Use an approved server-side configuration for Anthropic API credentials and OAuth tokens.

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

The Messages API beta requires its current beta header/version and API credentials; use Anthropic's linked documentation rather than copying the schematic above as a complete request. Add mutation tools only when the OAuth grant has `memory:write` and the API caller is authorized to use them.
