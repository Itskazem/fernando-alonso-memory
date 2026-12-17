# Connect Gemini

## Custom MCP availability

Gemini Apps currently supports adding a custom remote MCP app from Gemini web settings; after connecting, it can also be used in the Gemini mobile app. Google's current requirements include a personal Google Account, History enabled, English, US availability, and age 18 or over. This feature is not available for work/school accounts under the current help page. [Google custom app requirements and setup](https://support.google.com/gemini/answer/17209137)

The account context for this project is under 18, so Gemini custom-app setup is currently unavailable here. Do not try to bypass Google's eligibility checks. If account eligibility changes in the future, the intended MCP URL is:

```text
https://fernando-alonso-mcp.kazem-texora-bot.workers.dev/mcp
```

## Eligible account setup

After deployment and only if the account meets Google's current requirements:

1. Open Gemini web **Settings → Connected Apps → Custom apps**.
2. Add the deployed MCP URL.
3. Complete Google's OAuth flow; if asked, approve only `memory:read` or optionally `memory:write`.
4. Use `@fernando-memory` in a prompt to invoke it. Test read-only search first.

The server supports Dynamic Client Registration and OAuth 2.1 PKCE. Google's Connected Apps documentation describes MCP server development and Google's OAuth requirements; custom Connected Apps are currently a limited/preview feature, so availability can change. [Connected Apps platform](https://developers.google.com/connected-apps), [MCP guide](https://developers.google.com/connected-apps/mcp), [OAuth requirements](https://developers.google.com/connected-apps/mcp/oauth)

## Gemini API alternative

The Gemini API is a distinct developer integration path and does not make a custom MCP app appear in Gemini Apps. Current Gemini API terms require the API user to be 18+ and restrict API clients likely to be accessed by minors; API availability also depends on supported region and account eligibility. It is not a workaround for the current account limitation. [Gemini API terms](https://ai.google.dev/gemini-api/terms), [available regions](https://ai.google.dev/gemini-api/docs/available-regions)

## Native Google connections

Google's built-in Workspace Connected App can link Gmail and Calendar under its own account, age, region, and administrator requirements; it does not connect to this project's private memory API. Gemini's native Spotify link is for search/playback on supported mobile setups, not a replacement for MCP memory access. Check Google's [Connected Apps availability table](https://support.google.com/gemini/table/17434654) for current account-specific limits.
