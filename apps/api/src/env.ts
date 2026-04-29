function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

const env = {
  port: Number.parseInt(optional("PORT", "3000"), 10),
  keycloakIssuer: required("KEYCLOAK_ISSUER"),
  keycloakAudience: optional("KEYCLOAK_AUDIENCE", "account"),
};

export { env };
