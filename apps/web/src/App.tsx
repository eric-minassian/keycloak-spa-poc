import { useEffect, useState } from "react";
import { keycloak } from "./keycloak";
import { apiFetch } from "./api";

type MeResponse = {
  sub: string;
  preferred_username?: string;
  email?: string;
};

function App() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const authenticated = keycloak.authenticated ?? false;
  const username = keycloak.tokenParsed?.preferred_username as string | undefined;

  useEffect(() => {
    if (!authenticated) return;
    apiFetch("/me")
      .then(async (res) => {
        if (!res.ok) throw new Error(`API ${res.status}`);
        return (await res.json()) as MeResponse;
      })
      .then(setMe)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [authenticated]);

  if (!authenticated) {
    return (
      <main style={{ fontFamily: "system-ui", padding: 24 }}>
        <h1>Keycloak SPA POC</h1>
        <p>Not signed in.</p>
        <button onClick={() => keycloak.login()}>Sign in</button>
      </main>
    );
  }

  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>Keycloak SPA POC</h1>
      <p>Signed in as <strong>{username ?? "(unknown)"}</strong></p>
      <button onClick={() => keycloak.logout({ redirectUri: window.location.origin })}>
        Sign out
      </button>
      <h2>API /me</h2>
      {error ? <pre style={{ color: "crimson" }}>{error}</pre> : null}
      <pre>{me ? JSON.stringify(me, null, 2) : "loading…"}</pre>
    </main>
  );
}

export { App };
