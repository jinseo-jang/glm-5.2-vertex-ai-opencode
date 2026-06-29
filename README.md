# Self-Deploy GLM-5.2-FP8 on Gemini Enterprise Agent Platform (formerly Vertex AI) and Connect It to OpenCode

This guide explains, end to end, how to:

1. Self-deploy the **GLM-5.2-FP8** model to **Gemini Enterprise Agent Platform** (formerly Google Vertex AI; Model Garden one-click deploy).
2. Install and set up **OpenCode** (with the optional `oh-my-openagent` harness).
3. Connect the self-deployed GLM-5.2-FP8 endpoint to OpenCode, including a small
   **plugin** that auto-refreshes the Google OAuth token so the model "just works".

> **Naming update:** Google's **Vertex AI** has been rebranded to **Gemini Enterprise
> Agent Platform**. This guide uses the new product name in prose. **Technical
> identifiers keep the legacy `vertex`/`aiplatform` naming** and must not be renamed —
> e.g. the `vertexai` Python SDK, the `aiplatform.googleapis.com` API,
> `*.prediction.vertexai.goog` endpoints, the `VERTEX_LOCATION` env var, and OpenCode
> provider IDs like `google-vertex` / `vertex-glm-52`.

It is split into two versions of the same procedure:

- **Part A — For Humans**: narrative, with explanations and reasoning.
- **Part B — For Agents**: terse, deterministic, copy-pasteable steps with explicit
  verification gates.

Both parts assume the same concrete example values. Replace them with your own:

| Placeholder            | Example value used in this guide                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `PROJECT_ID`           | `my-gcp-project`                                                                                |
| `PROJECT_NUMBER`       | `123456789012`                                                                                   |
| `REGION`               | `asia-southeast1`                                                                                |
| `MODEL`                | `zai-org/glm-5-2@glm-5.2-fp8`                                                                     |
| `MACHINE_TYPE`         | `a4-highgpu-8g`                                                                                  |
| `ACCELERATOR`          | `NVIDIA_B200` × 8                                                                                |
| `SERVING_CONTAINER`    | `us-docker.pkg.dev/vertex-ai/vertex-vision-model-garden-dockers/pytorch-sglang-serve:airlock-v0.5.13.post1` |

---

## Prerequisites (both parts)

- A GCP project with billing enabled and sufficient **GPU quota** (8× B200 in your
  region is a large request — confirm quota before deploying).
- `gcloud` CLI installed and authenticated.
- Python 3 available.
- OpenCode `>= 1.4.0` installed (`opencode --version`).
- `bun` installed (only needed if you use the `oh-my-openagent` harness).

---

# Part A — For Humans

## Step 1. Authenticate to GCP

You need both a user login (for `gcloud` commands) and **Application Default
Credentials** (ADC) — the ADC file is what the OpenCode plugin will later use to
mint access tokens.

```bash
gcloud auth login
gcloud auth application-default login
gcloud config set project my-gcp-project
```

ADC is written to `~/.config/gcloud/application_default_credentials.json`. Confirm
it contains a `refresh_token`, `client_id`, and `client_secret` — the plugin reads
these three fields.

## Step 2. Enable the Gemini Enterprise Agent Platform API

```bash
gcloud services enable aiplatform.googleapis.com --project=my-gcp-project
```

## Step 3. Deploy GLM-5.2-FP8 from Model Garden

GLM-5.2 is published in Gemini Enterprise Agent Platform Model Garden by `zai-org`. The cleanest way to
deploy a self-hosted copy is the Model Garden Python SDK, which provisions a
dedicated endpoint, uploads the model, and attaches an SGLang serving container in
one call.

Install the SDK and run the deploy script:

```bash
pip install google-cloud-aiplatform --break-system-packages
```

```python
# deploy_glm.py
import vertexai
from vertexai import model_garden

vertexai.init(project="my-gcp-project", location="asia-southeast1")

model = model_garden.OpenModel("zai-org/glm-5-2@glm-5.2-fp8")
endpoint = model.deploy(
    accept_eula=True,
    machine_type="a4-highgpu-8g",
    accelerator_type="NVIDIA_B200",
    accelerator_count=8,
    serving_container_image_uri=(
        "us-docker.pkg.dev/vertex-ai/vertex-vision-model-garden-dockers/"
        "pytorch-sglang-serve:airlock-v0.5.13.post1"
    ),
    endpoint_display_name="glm-5-2-fp8-opencode",
    model_display_name="glm-5-2-fp8-opencode",
    use_dedicated_endpoint=True,
    reservation_affinity_type="NO_RESERVATION",
)

print("Endpoint:", endpoint.resource_name)
```

```bash
python3 deploy_glm.py
```

> **Why a dedicated endpoint?** `use_dedicated_endpoint=True` gives the endpoint its
> own DNS name on `*.prediction.vertexai.goog`. This is the address you will point
> OpenCode at, and it exposes an **OpenAI-compatible** API (`/chat/completions`)
> because the SGLang container serves one.

Deployment takes ~15–45 minutes (model download + GPU provisioning). The call
prints an operation; you can move on to OpenCode setup while it finishes.

## Step 4. Confirm the deployment and get the dedicated DNS

Once the long-running operation reports `done: true`, fetch the endpoint and read
its `dedicatedEndpointDns` field — **this exact DNS is required**; a guessed URL
will 404.

```bash
ACCESS_TOKEN=$(gcloud auth print-access-token)

curl -s "https://asia-southeast1-aiplatform.googleapis.com/v1/projects/my-gcp-project/locations/asia-southeast1/endpoints" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

Look for:

- `name: .../endpoints/ENDPOINT_ID`
- `dedicatedEndpointDns: ENDPOINT_ID.asia-southeast1-PROJECT_NUMBER.prediction.vertexai.goog`
- `deployedModels[].status.availableReplicaCount: 1` (means it is serving)

The OpenAI-compatible chat URL has this shape (note the **full Vertex path** after
the host):

```
https://<DEDICATED_DNS>/v1/projects/<PROJECT_NUMBER>/locations/<REGION>/endpoints/<ENDPOINT_ID>/chat/completions
```

Quick smoke test:

```bash
curl -s -X POST \
  "https://<DEDICATED_DNS>/v1/projects/123456789012/locations/asia-southeast1/endpoints/<ENDPOINT_ID>/chat/completions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Say hi"}],"max_tokens":50}'
```

You should get a JSON `chat.completion` response. (GLM-5.2 is a reasoning model;
short `max_tokens` may fill `reasoning_content` and leave `content` empty — raise
`max_tokens` to see the final answer.)

## Step 5. Install OpenCode (and optionally oh-my-openagent)

If OpenCode isn't installed:

```bash
curl -fsSL https://opencode.ai/install | bash
```

Optional harness (`oh-my-openagent`) — recommended for multi-agent workflows. With
no external subscriptions:

```bash
curl -fsSL https://bun.sh/install | bash    # if bun is missing
export PATH="$HOME/.bun/bin:$PATH"
bunx oh-my-openagent install --no-tui --platform=opencode \
  --claude=no --openai=no --gemini=no --copilot=no \
  --opencode-zen=no --zai-coding-plan=no --opencode-go=no \
  --kimi-for-coding=no --vercel-ai-gateway=no
```

This registers the plugin in `~/.config/opencode/opencode.jsonc` and writes
per-agent model mappings to `~/.config/opencode/oh-my-openagent.json`.

## Step 6. Register the model as a custom provider in OpenCode

Edit `~/.config/opencode/opencode.jsonc`. Add a custom provider that uses the
OpenAI-compatible package and points `baseURL` at everything **up to but not
including** `/chat/completions` (the AI SDK appends that path itself).

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["oh-my-openagent@latest"],
  "provider": {
    "vertex-glm-52": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "GLM-5.2 (Gemini Enterprise Agent Platform)",
      "options": {
        "baseURL": "https://<DEDICATED_DNS>/v1/projects/123456789012/locations/asia-southeast1/endpoints/<ENDPOINT_ID>",
        "apiKey": "placeholder-token-injected-by-plugin"
      },
      "models": {
        "glm-5-2-fp8": {
          "name": "GLM-5.2-FP8",
          "limit": { "context": 131072, "output": 8192 }
        }
      }
    }
  }
}
```

> `apiKey` is a required placeholder. The plugin in the next step overwrites the
> `Authorization` header at request time, so the literal value never matters.

## Step 7. Add the token auto-refresh plugin

The OpenAI-compatible provider does **not** understand Google ADC. Without help it
would send a static (and quickly expired) token. The plugin below intercepts every
chat request, and **if the provider's `baseURL` points at a Gemini Enterprise Agent Platform
dedicated endpoint**, it mints a fresh Google OAuth access token from your ADC and injects it.

Create `~/.config/opencode/plugin/vertex-glm-auth.ts` (a ready-to-copy copy of
this file also ships in this repo at [`plugin/vertex-glm-auth.ts`](plugin/vertex-glm-auth.ts)):

```ts
import type { Plugin } from "@opencode-ai/plugin"
import { readFileSync } from "fs"
import { homedir } from "os"
import { join } from "path"

// Auto-refresh Google OAuth tokens for ANY Gemini Enterprise Agent Platform dedicated-endpoint provider.
// Detection is by baseURL pattern, so new self-deployed providers need no code change.

const VERTEX_ENDPOINT_PATTERN = "prediction.vertexai.goog"
const CRED_PATH = join(homedir(), ".config/gcloud/application_default_credentials.json")

let cachedToken: string | undefined
let cachedExpiry = 0

async function getToken(): Promise<string> {
  const now = Date.now()
  if (cachedToken && now < cachedExpiry - 60_000) return cachedToken

  const creds = JSON.parse(readFileSync(CRED_PATH, "utf-8")) as {
    client_id: string
    client_secret: string
    refresh_token: string
  }

  const body = new URLSearchParams({
    client_id: creds.client_id,
    client_secret: creds.client_secret,
    refresh_token: creds.refresh_token,
    grant_type: "refresh_token",
  })

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!res.ok) throw new Error(`Vertex token refresh failed: ${res.status} ${await res.text()}`)

  const data = (await res.json()) as { access_token: string; expires_in: number }
  cachedToken = data.access_token
  cachedExpiry = now + data.expires_in * 1000
  return cachedToken
}

function isVertexDedicatedEndpoint(input: any): boolean {
  const baseURL: string | undefined =
    input?.provider?.options?.baseURL ?? input?.provider?.info?.options?.baseURL
  return typeof baseURL === "string" && baseURL.includes(VERTEX_ENDPOINT_PATTERN)
}

export default (async () => {
  return {
    "chat.headers": async (input: any, output) => {
      if (isVertexDedicatedEndpoint(input)) {
        const token = await getToken()
        output.headers["Authorization"] = `Bearer ${token}`
      }
    },
  }
}) satisfies Plugin
```

Files in `~/.config/opencode/plugin/*.ts` are auto-discovered — no extra config
entry needed.

## Step 8. (Optional) Route oh-my-openagent agents to GLM-5.2

Edit `~/.config/opencode/oh-my-openagent.json` and set agent/category models to
`vertex-glm-52/glm-5-2-fp8`. Example for the main agents:

```json
{
  "agents": {
    "hephaestus": { "model": "vertex-glm-52/glm-5-2-fp8" },
    "oracle":     { "model": "vertex-glm-52/glm-5-2-fp8" },
    "prometheus": { "model": "vertex-glm-52/glm-5-2-fp8" }
  }
}
```

## Step 9. Restart and verify

OpenCode loads config only at startup. Open a **new** terminal and run:

```bash
opencode
# in the TUI:
/models      # confirm "vertex-glm-52/glm-5-2-fp8" appears
```

Or headless:

```bash
echo "2+2?" | opencode run --model vertex-glm-52/glm-5-2-fp8
# expected: 4
```

No environment variables are required — the plugin handles auth and refreshes the
token automatically (cached until ~1 minute before expiry).

## Troubleshooting (humans)

| Symptom | Cause / Fix |
| --- | --- |
| `Request is missing required authentication credential` | Plugin not loaded or ADC missing. Confirm `~/.config/opencode/plugin/vertex-glm-auth.ts` exists and `application_default_credentials.json` has a `refresh_token`. Restart OpenCode. |
| `HTTP 404` on chat | Wrong URL. Use the exact `dedicatedEndpointDns` and include the full `/v1/projects/.../endpoints/<ID>` path. `baseURL` must NOT end with `/chat/completions`. |
| `Dedicated Endpoint cannot be accessed through the shared domain` | You used `aiplatform.googleapis.com`. Use the `*.prediction.vertexai.goog` host instead. |
| Model not in `/models` | Config is read at startup. Quit and relaunch OpenCode. |
| Empty `content`, only `reasoning_content` | Reasoning model; increase `max_tokens`. |

---

# Part B — For Agents

> Execute steps in order. Do not skip verification gates (lines marked `VERIFY`).
> Replace `PROJECT_ID`, `PROJECT_NUMBER`, `REGION`, `ENDPOINT_ID`, `DEDICATED_DNS`
> with real values discovered at runtime. Never hardcode the dedicated DNS — always
> read it from the endpoint resource.

## B0. Variables

```
PROJECT_ID=my-gcp-project
PROJECT_NUMBER=123456789012
REGION=asia-southeast1
MODEL=zai-org/glm-5-2@glm-5.2-fp8
MACHINE_TYPE=a4-highgpu-8g
ACCEL=NVIDIA_B200
ACCEL_COUNT=8
CONTAINER=us-docker.pkg.dev/vertex-ai/vertex-vision-model-garden-dockers/pytorch-sglang-serve:airlock-v0.5.13.post1
```

## B1. Auth

```bash
gcloud auth login
gcloud auth application-default login
gcloud config set project "$PROJECT_ID"
```

VERIFY: `test -f ~/.config/gcloud/application_default_credentials.json` AND the
file contains keys `refresh_token`, `client_id`, `client_secret`. If missing,
re-run `gcloud auth application-default login`.

> Non-interactive environments: if `gcloud` cannot refresh, mint tokens directly
> from the ADC file (used later by the plugin too):
>
> ```bash
> python3 - <<'PY'
> import json,urllib.request,urllib.parse,os
> c=json.load(open(os.path.expanduser("~/.config/gcloud/application_default_credentials.json")))
> d=urllib.parse.urlencode({k:c[k] for k in("client_id","client_secret","refresh_token")}|{"grant_type":"refresh_token"}).encode()
> print(json.load(urllib.request.urlopen(urllib.request.Request("https://oauth2.googleapis.com/token",data=d)))["access_token"])
> PY
> ```

## B2. Enable API

```bash
gcloud services enable aiplatform.googleapis.com --project="$PROJECT_ID"
```

VERIFY: `gcloud services list --enabled --project="$PROJECT_ID" | grep aiplatform`

## B3. Deploy

```bash
pip install google-cloud-aiplatform --break-system-packages -q
python3 - <<'PY'
import vertexai
from vertexai import model_garden
vertexai.init(project="my-gcp-project", location="asia-southeast1")
m = model_garden.OpenModel("zai-org/glm-5-2@glm-5.2-fp8")
ep = m.deploy(
    accept_eula=True,
    machine_type="a4-highgpu-8g",
    accelerator_type="NVIDIA_B200",
    accelerator_count=8,
    serving_container_image_uri="us-docker.pkg.dev/vertex-ai/vertex-vision-model-garden-dockers/pytorch-sglang-serve:airlock-v0.5.13.post1",
    endpoint_display_name="glm-5-2-fp8-opencode",
    model_display_name="glm-5-2-fp8-opencode",
    use_dedicated_endpoint=True,
    reservation_affinity_type="NO_RESERVATION",
)
print(ep.resource_name)
PY
```

This is a long-running operation. Poll until done before B4.

## B4. Discover endpoint (MANDATORY — do not guess URLs)

```bash
ACCESS_TOKEN=$(gcloud auth print-access-token)
curl -s "https://$REGION-aiplatform.googleapis.com/v1/projects/$PROJECT_ID/locations/$REGION/endpoints" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

Extract from the endpoint whose `displayName == glm-5-2-fp8-opencode`:

- `ENDPOINT_ID` = last path segment of `name`
- `DEDICATED_DNS` = field `dedicatedEndpointDns`

VERIFY (serving): `deployedModels[0].status.availableReplicaCount >= 1`.
If `0`, wait and re-poll.

VERIFY (reachable):

```bash
curl -s -o /dev/null -w "%{http_code}" -X POST \
  "https://$DEDICATED_DNS/v1/projects/$PROJECT_NUMBER/locations/$REGION/endpoints/$ENDPOINT_ID/chat/completions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"hi"}],"max_tokens":10}'
# expect: 200
```

## B5. Ensure OpenCode + harness

```bash
command -v opencode || curl -fsSL https://opencode.ai/install | bash
command -v bun || (curl -fsSL https://bun.sh/install | bash; export PATH="$HOME/.bun/bin:$PATH")
bunx oh-my-openagent install --no-tui --platform=opencode \
  --claude=no --openai=no --gemini=no --copilot=no \
  --opencode-zen=no --zai-coding-plan=no --opencode-go=no \
  --kimi-for-coding=no --vercel-ai-gateway=no
```

VERIFY: `opencode --version` prints `>= 1.4.0`.

## B6. Write provider config

Merge into `~/.config/opencode/opencode.jsonc` (preserve existing `plugin` and
other keys). `baseURL` ends at the endpoint ID — NOT `/chat/completions`.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["oh-my-openagent@latest"],
  "provider": {
    "vertex-glm-52": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "GLM-5.2 (Gemini Enterprise Agent Platform)",
      "options": {
        "baseURL": "https://<DEDICATED_DNS>/v1/projects/<PROJECT_NUMBER>/locations/<REGION>/endpoints/<ENDPOINT_ID>",
        "apiKey": "placeholder-token-injected-by-plugin"
      },
      "models": {
        "glm-5-2-fp8": { "name": "GLM-5.2-FP8", "limit": { "context": 131072, "output": 8192 } }
      }
    }
  }
}
```

## B7. Write auth plugin

Write the file `~/.config/opencode/plugin/vertex-glm-auth.ts` with the exact
contents from Part A, Step 7 (or copy `plugin/vertex-glm-auth.ts` from this repo).
Detection is by the `prediction.vertexai.goog` baseURL substring, so this plugin
covers every current and future Gemini Enterprise Agent Platform dedicated-endpoint provider without
modification.

VERIFY: `test -f ~/.config/opencode/plugin/vertex-glm-auth.ts`

## B8. (Optional) Route agents

In `~/.config/opencode/oh-my-openagent.json`, set desired `agents.*.model` and
`categories.*.model` to `vertex-glm-52/glm-5-2-fp8`.

## B9. Verify end to end

Run in a fresh shell with NO auth env vars set (proves the plugin works):

```bash
env -u GOOGLE_APPLICATION_CREDENTIALS_TOKEN \
  bash -c 'echo "2+2?" | opencode run --model vertex-glm-52/glm-5-2-fp8'
# PASS if output contains "4"
```

VERIFY: `opencode models | grep -q '^vertex-glm-52/glm-5-2-fp8$'`

## B10. Failure remediation map

| Observed | Action |
| --- | --- |
| 404 from chat | Re-read `dedicatedEndpointDns`; ensure full `/v1/projects/.../endpoints/<ID>` path; ensure `baseURL` has no trailing `/chat/completions`. |
| 400 "shared domain" | Switch host to `*.prediction.vertexai.goog`. |
| Missing auth credential | Plugin not loaded or ADC missing/expired; confirm plugin file path and ADC `refresh_token`; restart OpenCode. |
| Model absent from `/models` | Restart OpenCode (config is startup-only). |
| `availableReplicaCount: 0` | Deployment still provisioning; wait and re-poll B4. |

---

## Appendix: Native Gemini Enterprise Agent Platform models vs. self-deployed

OpenCode's built-in `google-vertex` provider already serves Gemini Enterprise Agent Platform **MaaS** and
first-party models (Gemini, Claude, and MaaS such as `zai-org/glm-5-maas`,
`moonshotai/kimi-k2-thinking-maas`) using ADC automatically — it needs only
`GOOGLE_CLOUD_PROJECT` and `VERTEX_LOCATION` env vars and **no plugin**.

The plugin in this guide is required **only** for **self-deployed dedicated
endpoints** (`*.prediction.vertexai.goog`), which are reached over an
OpenAI-compatible path that the native provider does not handle.

| Type | Example model id | Auth |
| --- | --- | --- |
| Native / MaaS | `google-vertex/zai-org/glm-5-maas` | AI SDK ADC (automatic) |
| Self-deployed | `vertex-glm-52/glm-5-2-fp8` | This plugin (Bearer injection) |
