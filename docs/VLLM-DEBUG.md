# Diagnosing a DeepSeek V4.1 Flash vLLM stream in Bloom

**For an agent picking this up:** determine whether a reply that only appears after pressing **Stop** is caused by the vLLM request shape, Bloom's stream parser/state, or Bloom's browser SSE connection. Report evidence; do not change product code as part of this test.

## Symptom

Bloom sends `hi` to Sakura with a vLLM connection. The UI shows **“Waiting for the model…”** even after the response is present server-side; pressing **Stop** makes the response appear. The same vLLM endpoint works with Muse Glimmer. The user's other client can use DeepSeek V4.1 Flash on that endpoint with auto settings.

## Safety

- Use a disposable Bloom data directory (`BLOOM_B_DATA="$(mktemp -d)"`) and synthetic chats.
- Do not print API keys, private URLs, character cards or full user transcripts in the report.
- Run the deterministic `bloom` test first; it makes no network requests.
- Keep prompts to `hi` and avoid paid/large requests where possible. Do not modify `server/`, `src/` or `public/` while diagnosing.
- Do not commit the generated report; paste the redacted output in the issue or chat.

## Scripts

`scripts/diagnose-vllm.mjs` has two modes:

### 1. Bloom parser/state baseline (offline)

```bash
node scripts/diagnose-vllm.mjs bloom
```

This starts temporary mock vLLM streams and runs them through `complete()` in `server/inference.mjs`. No API key or network is needed. It exercises:

| Scenario | What it tests |
| --- | --- |
| `normal` | Plain content stream |
| `reasoning-then-content` | vLLM `delta.reasoning` followed by `delta.content` |
| `both-fields` | `reasoning_content: ""` plus populated `reasoning` |
| `reasoning-only` | Answer in `reasoning`, empty `content` |
| `stall-after-content` | Content arrives, stream stays open with no finish |
| `stall-in-reasoning` | Reasoning arrives, stream stays open with no finish |
| `no-finish-close` | Stream closes without `finish_reason` or `[DONE]` |

Expected baseline at Bloom `9f16ce5`:

```text
[bloom:normal] resolved finish=stop text="Hello" thought=""
[bloom:reasoning-then-content] resolved finish=stop text="Hello" thought="Think."
[bloom:both-fields] resolved finish=stop text="Hello" thought=""            # reasoning dropped
[bloom:reasoning-only] resolved finish=stop text="" thought="Only reasoning"
[bloom:stall-after-content] rejected ... text="Hello" ...                  # only after abort
[bloom:stall-in-reasoning] rejected ... thought="Thinking..." ...          # only after abort
[bloom:no-finish-close] rejected name=Error message="The model disconnected before finishing." text="Hello"
```

The older baseline above documents a lost field. Current Bloom should preserve the populated reasoning in `both-fields`. Record any other difference.

### 2. Real vLLM endpoint comparison

Run where the endpoint is reachable (for example inside Cloud Shell). Use the exact model ID returned by `/v1/models`.

```bash
export VLLM_URL='https://your-vllm-host/v1'
export MODEL='deepseek-ai/DeepSeek-V4.1-Flash'
export VLLM_KEY='...'                 # omit if not required
export VLLM_TIMEOUT_MS=30000          # lower to 15000 if you want faster stall detection
node scripts/diagnose-vllm.mjs endpoint
```

The script sends the same short prompt with these bodies:

- `bloom-default`: `stream: true`, `stream_options.include_usage: true`, `temperature: 0.8`, `top_p: 0.95` (Bloom's default shape)
- `no-stream-options`: same without `stream_options`
- `thinking-off`: adds `chat_template_kwargs.enable_thinking: false`
- `thinking-key-false`: adds `chat_template_kwargs.thinking: false`
- `effort-low`: adds `reasoning_effort: "low"`
- `max-tokens-512`: adds `max_tokens: 512`
- `non-streaming`: `stream: false`

The output reports each event's keys and lengths, `finish_reason`, `[DONE]`, timeout, and summary counts. No API key or message text is printed.

Interpretation:

| Observation | Likely layer |
| --- | --- |
| `bloom-default` streams content, `finish=stop`, `done=true` | Endpoint is fine; test Bloom browser/SSE below |
| `bloom-default` stalls, `no-stream-options` works | `stream_options` handling in endpoint/Bloom |
| `bloom-default` stalls, `thinking-off` works | DeepSeek default thinking / request control |
| Only `r=` or `rc=` grows, `contentLen=0` | Answer is in reasoning; Bloom may show Thinking or reject empty content |
| `rc=0` and `r>0` on the same chunk | Bloom should keep the populated `reasoning` field exactly once |
| No `finish` and no `[DONE]`, timeout | Stream stalls; Bloom waits indefinitely until Stop |
| HTTP 400/422 | Parameter rejection; inspect the error body (for example unsupported `reasoning_effort`) |

## 3. Bloom browser and SSE check

Start an isolated Bloom instance:

```bash
export BLOOM_B_DATA="$(mktemp -d)"
PORT=3004 ./start.sh
```

Configure the vLLM connection in Bloom, select DeepSeek V4.1 Flash and send `hi`.

In the browser:

1. Open DevTools → **Network**, filter for `events`, and select the `/api/events` request.
2. Watch whether `data:` lines arrive while the UI says “Waiting for the model…”.
   - No `data:` lines until Stop/reload: the browser SSE path or Cloud Shell proxy is buffering/failing.
   - `data:` lines contain `reasoning` but no `content`: the model is still thinking or the answer is in reasoning.
   - `data:` lines contain `content` but the UI still waits: inspect the client update path (`src/events.ts`, `src/main.tsx`).
3. Check whether a **Thinking · ~N tokens** block appears while waiting.
   - Yes: Bloom is receiving reasoning; the model has not produced visible content yet.
   - No: either SSE is not delivering or Bloom is dropping the reasoning field.
4. Check the browser console for `Reconnecting…`, EventSource errors or HTTP 5xx/504s.
5. Test a direct connection instead of Cloud Shell web preview:

   ```bash
   gcloud cloud-shell ssh --ssh-flag="-L 3004:localhost:3004"
   ```

   Open `https://localhost:3004`, accept the self-signed certificate and repeat. If streaming works through the tunnel but not the preview URL, the proxy is the problem.
6. After pressing **Stop**, inspect the last job in the isolated database:

   ```bash
   sqlite3 "$BLOOM_B_DATA/bloom.db" \
     "select id,status,error,model,at from jobs order by at desc limit 5;"
   ```

   If `sqlite3` is unavailable, use the Bloom UI or a Node `node:sqlite` query. The database file is `bloom.db` inside `BLOOM_B_DATA` (`server/index.mjs:56`).

   - `done`: the model finished; only live updates were missing.
   - `stopped`: Stop aborted an unfinished stream.
   - `failed` with `No visible answer returned`: reasoning-only or empty content.

## Relevant Bloom code

- Request body: `server/inference.mjs:270-278` (`stream: true`, `stream_options.include_usage`, tools).
- Default sampling: `src/api.ts:704-705` (`temperature: 0.8`, `top_p: 0.95`).
- Thinking control: `src/api.ts:780-793` (`Auto` sends no `chat_template_kwargs`).
- Auto reply limit: `server/core.mjs:766-773` (no `max_tokens` when automatic).
- vLLM provider fields: `server/providers.mjs:73-82` (has `chat_template_kwargs` and `thinking_token_budget`; no `reasoning_effort`).
- Stream parsing in `server/inference.mjs` uses the first nonempty text field from `reasoning_content` and `reasoning`. A stream must end with a finish reason or `[DONE]`.
- Delta checkpoints: `server/core.mjs:1273-1278`; final status: `server/core.mjs:1877`.
- SSE server: `server/events.mjs:28-38`; client: `src/events.ts:76-110`.
- Stop refresh: `src/main.tsx:397-406`.
- Waiting message: `src/chat.tsx:306,464`.

## Report template

```text
Bloom SHA:
Node version:
Endpoint reachable from: (Cloud Shell / laptop / tunnel)
Model ID:
Working client (if known) and its streaming/auto behavior:

## Offline baseline
<copy the [bloom:*] lines from node scripts/diagnose-vllm.mjs bloom>

## Endpoint results
<copy the [case] summary/event lines; redact URL/key and any error body secrets>

## Browser/SSE
- /api/events data lines observed before Stop: yes/no
- Thinking block while waiting: yes/no
- Direct tunnel result:
- Job row after Stop: status/error

## Conclusion
<which layer: request shape / Bloom parser / SSE transport / reasoning-only content>
<one recommended next check or fix>
```
