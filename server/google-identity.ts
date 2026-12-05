import { OAuth2Client } from "google-auth-library";

export type VerifiedGoogleIdentity = {
  subject: string;
  email: string;
  name: string;
  picture: string | null;
};

let client: OAuth2Client | undefined;

export function getConfiguredGoogleClientIds(env: NodeJS.ProcessEnv = process.env) {
  return Array.from(new Set(
    [
      env.GOOGLE_CLIENT_IDS,
      env.GOOGLE_WEB_CLIENT_ID,
      env.GOOGLE_CLIENT_ID,
      env.VITE_GOOGLE_CLIENT_ID,
    ]
      .flatMap((value) => (value ?? "").split(","))
      .map((value) => value.trim())
      .filter(Boolean),
  ));
}

export async function verifyGoogleIdentityToken(
  idToken: string,
): Promise<VerifiedGoogleIdentity | null> {
  if (!idToken || idToken.length > 16_384) return null;
  const audiences = getConfiguredGoogleClientIds();
  if (!audiences.length) {
    throw new Error("Google sign-in is not configured on this server.");
  }
  client ??= new OAuth2Client();
  const ticket = await client.verifyIdToken({ idToken, audience: audiences });
  const payload = ticket.getPayload();
  if (
    !payload?.sub ||
    !payload.email ||
    payload.email_verified !== true
  ) return null;

  return {
    subject: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: payload.name?.trim() || payload.email,
    picture: payload.picture ?? null,
  };
}
