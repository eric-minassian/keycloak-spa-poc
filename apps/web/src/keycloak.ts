import Keycloak from "keycloak-js";
import { env } from "./env";

const keycloak = new Keycloak({
  url: env.keycloakUrl,
  realm: env.keycloakRealm,
  clientId: env.keycloakClientId,
});

let initPromise: Promise<boolean> | null = null;

function init(): Promise<boolean> {
  if (initPromise) return initPromise;
  initPromise = keycloak.init({
    onLoad: "check-sso",
    silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
    pkceMethod: "S256",
  });
  return initPromise;
}

function getToken(): string | undefined {
  return keycloak.token;
}

async function ensureFreshToken(minValiditySeconds = 30): Promise<string | undefined> {
  if (!keycloak.authenticated) return undefined;
  await keycloak.updateToken(minValiditySeconds);
  return keycloak.token;
}

export { keycloak, init, getToken, ensureFreshToken };
