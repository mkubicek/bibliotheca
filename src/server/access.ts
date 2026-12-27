import { createRemoteJWKSet, errors, jwtVerify } from "jose";

export interface AccessSignIn {
  teamDomain: URL;
  audience: string;
  ownerEmail: string;
  /** OAuth sign-in for MCP clients on its own hostname. See agent-sign-in.ts. */
  agents?: {
    origin: URL;
    audience: string;
    readFeedback: boolean;
    writeComments?: boolean;
  };
}

/**
 * Checks the identity assertion Cloudflare Access adds to requests it has
 * authenticated. The header alone proves nothing: it has to be signed by the
 * team's keys, issued for this application and name the owner.
 */
export function createAccessVerifier({
  teamDomain,
  audience,
  ownerEmail,
}: AccessSignIn) {
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain));
  return async (assertion: string | undefined): Promise<boolean> => {
    if (!assertion) return false;
    try {
      const { payload } = await jwtVerify(assertion, keys, {
        issuer: teamDomain.origin,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp"],
      });
      const owner =
        typeof payload.email === "string" &&
        payload.email.toLowerCase() === ownerEmail.toLowerCase();
      if (!owner) console.warn("Access assertion rejected:", "not the owner");
      return owner;
    } catch (error) {
      // The code tells a rejected token from unreachable keys without logging either.
      console.warn(
        "Access assertion rejected:",
        error instanceof errors.JOSEError ? error.code : "keys unavailable",
      );
      return false;
    }
  };
}
