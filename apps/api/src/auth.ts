import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { env } from "./env.js";

const jwks = createRemoteJWKSet(new URL(`${env.keycloakIssuer}/protocol/openid-connect/certs`));

type Claims = JWTPayload & {
  preferred_username?: string;
  email?: string;
};

async function verifyBearer(authHeader: string | undefined): Promise<Claims> {
  if (!authHeader?.toLowerCase().startsWith("bearer ")) {
    throw new Error("Missing bearer token");
  }
  const token = authHeader.slice("bearer ".length).trim();
  const { payload } = await jwtVerify(token, jwks, {
    issuer: env.keycloakIssuer,
    audience: env.keycloakAudience,
  });
  return payload as Claims;
}

export { verifyBearer };
export type { Claims };
