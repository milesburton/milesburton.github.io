import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { ViewerAuth } from './config.js';

// Viewer authorisation. With Cloudflare Access in front, every request carries a signed
// JWT; checking it here means a request that reaches the origin without passing Access
// (for example from the LAN) is still refused.

export type Authorise = (headers: { readonly get: (name: string) => string | undefined }) => Promise<boolean>;

export const tokenFrom = (headers: {
  readonly get: (name: string) => string | undefined;
}): string | undefined => {
  const header = headers.get('cf-access-jwt-assertion');
  if (header) return header;
  const cookie = headers.get('cookie') ?? '';
  return cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('CF_Authorization='))
    ?.slice('CF_Authorization='.length);
};

export const accessVerifier =
  (keys: JWTVerifyGetKey, teamDomain: string, audience: string): Authorise =>
  async (headers) => {
    const token = tokenFrom(headers);
    if (!token) return false;
    try {
      await jwtVerify(token, keys, {
        issuer: `https://${teamDomain}`,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp'],
      });
      return true;
    } catch {
      return false;
    }
  };

export const authoriserFor = (auth: ViewerAuth): Authorise =>
  auth.mode === 'none'
    ? async () => true
    : accessVerifier(
        createRemoteJWKSet(new URL(`https://${auth.teamDomain}/cdn-cgi/access/certs`)),
        auth.teamDomain,
        auth.audience,
      );
