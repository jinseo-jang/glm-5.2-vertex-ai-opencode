import type { Plugin } from "@opencode-ai/plugin"
import { readFileSync } from "fs"
import { homedir } from "os"
import { join } from "path"

// Vertex AI self-deployed(dedicated endpoint) provider용 OAuth 토큰 자동 갱신 플러그인.
//
// 동작 방식:
//   - provider의 baseURL이 Vertex AI 전용 엔드포인트 도메인(prediction.vertexai.goog)을
//     가리키면, 자동으로 Google OAuth access_token을 발급해 Authorization 헤더에 주입한다.
//   - gcloud application default credentials의 refresh_token으로 토큰을 발급하고,
//     만료 1분 전까지 메모리에 캐시한다.
//
// 따라서 앞으로 self-deployed 모델(provider)을 새로 추가해도, baseURL만
// prediction.vertexai.goog 도메인이면 이 플러그인이 별도 수정 없이 자동 적용된다.

// Vertex AI dedicated endpoint를 식별하는 도메인 패턴.
const VERTEX_ENDPOINT_PATTERN = "prediction.vertexai.goog"
const CRED_PATH = join(homedir(), ".config/gcloud/application_default_credentials.json")

let cachedToken: string | undefined
let cachedExpiry = 0

async function getToken(): Promise<string> {
  const now = Date.now()
  if (cachedToken && now < cachedExpiry - 60_000) {
    return cachedToken
  }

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

  if (!res.ok) {
    throw new Error(`Vertex token refresh failed: ${res.status} ${await res.text()}`)
  }

  const data = (await res.json()) as { access_token: string; expires_in: number }
  cachedToken = data.access_token
  cachedExpiry = now + data.expires_in * 1000
  return cachedToken
}

// 해당 provider가 Vertex AI dedicated endpoint를 사용하는지 baseURL로 판별.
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
