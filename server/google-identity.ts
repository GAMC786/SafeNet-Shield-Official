import { OAuth2Client } from "google-auth-library";

export type VerifiedGoogleIdentity = {
  subject: string;
  email: string;
  name: string;
  picture: string | null;
};

let client: OAuth2Client | undefined;

function googleClientIds() {
  return (process.env.GOOGLE_CLIENT_IDS ?? process.env.GOOGLE_CLIENT_ID ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function verifyGoogleIdentityToken(
  idToken: string,
): Promise<VerifiedGoogleIdentity | null> {
  if (!idToken || idToken.length > 16_384) return null;
  const audiences = googleClientIds();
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
