type AppEnv = {
  keycloakUrl: string;
  keycloakRealm: string;
  keycloakClientId: string;
  apiBaseUrl: string;
};

const env: AppEnv = {
  keycloakUrl: import.meta.env.VITE_KEYCLOAK_URL ?? "http://localhost:8080",
  keycloakRealm: import.meta.env.VITE_KEYCLOAK_REALM ?? "spa-poc",
  keycloakClientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID ?? "spa",
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? "/api",
};

export { env };
