# Connect Hermes to shared memory

This Worker exposes a small REST API for shared memories. Hermes can use it through a custom Hermes tool/plugin (or an HTTP-capable tool) that sends requests to the API. This project does not install or change Hermes configuration automatically.

## Connection details

- Base URL: `https://ai-shared-memory.kazem-texora-bot.workers.dev`.
- Authentication: send `Authorization: Bearer $SHARED_MEMORY_API_TOKEN` on every `/v1` request.
- Keep `SHARED_MEMORY_API_TOKEN` in Hermes' local secret environment, such as its private `.env` file. Do not put it in a prompt, tool output, source file, or shared memory.
- Requests and responses use JSON. The API accepts requests from server side tools without CORS; browser based clients need their exact origin listed in `CORS_ORIGINS`.

Hermes' built-in memory providers have provider-specific schemas and do not automatically connect to this custom REST API. Add a small tool/plugin wrapper with operations such as `search_memory`, `get_memory`, `store_memory`, `update_memory`, and `archive_memory`; each operation should call the matching endpoint below. See the [Hermes memory provider guide](https://hermesagent.com/docs/user-guide/features/memory-providers) for its existing provider model and the [Hermes environment variable reference](https://hermesagent.com/docs/reference/environment-variables) for local secret configuration.

## API operations

### Search and list

`GET /v1/memories?q=<text>&category=<category>&status=<status>&limit=<n>&offset=<n>`

Categories: `profile`, `projects`, `preferences`, `knowledge`. Status is `active` or `archived`. Status defaults to `active`; limit defaults to 50 and supports 1–100; offset defaults to 0. Text search matches title or content, case insensitively.

### Read one

`GET /v1/memories/<uuid>`

### Store one

`POST /v1/memories`

```json
{
  "category": "knowledge",
  "title": "User prefers concise summaries",
  "content": "When summarizing, lead with the decision and list only key details.",
  "source": "hermes"
}
```

The server creates the ID and sets status to `active`. A create audit entry is recorded.

### Update one

`PATCH /v1/memories/<uuid>` with one or more of `title`, `content`, `category`, `status`, and `source`. An update audit entry is recorded.

### Archive one

`POST /v1/memories/<uuid>/archive`. This marks the memory archived; it does not permanently delete it. An archive audit entry is recorded.

Errors use `{ "error": { "code": "...", "message": "..." } }`. A 401 means the token is absent or invalid. A 404 means the requested memory was not found.

## Safe connection check

From a terminal where the token is already set in the environment, test the deployed health route and authenticated search:

```sh
curl -fsS "$SHARED_MEMORY_BASE_URL/health"
curl -fsS -H "Authorization: Bearer $SHARED_MEMORY_API_TOKEN" \
  "$SHARED_MEMORY_BASE_URL/v1/memories?limit=1"
```

Do not enable automatic writeback until the Hermes wrapper can filter sensitive content and set a clear `source` value (for example, `hermes:<profile>`). Start with explicit store/search calls, then add automatic memory capture only after checking the written records.
