import { env } from "./env";
import { ensureFreshToken } from "./keycloak";

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await ensureFreshToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${env.apiBaseUrl}${path}`, { ...init, headers });
}

export { apiFetch };
