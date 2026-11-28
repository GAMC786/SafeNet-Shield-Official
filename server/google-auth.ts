import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, Request } from "express";
import { and, eq, gt } from "drizzle-orm";
import { googleAuthIdentities, safeNetAuthSessions } from "@shared/schema";
import { db } from "./db";
import { resolveCanonicalUserId } from "./auth";
import { verifyGoogleIdentityToken } from "./google-identity";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = "safenet_session";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function sessionToken(req: Request) {
  const bearer = req.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{40,128})$/i)?.[1];
  if (bearer) return bearer;
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)) : "";
}

export async function getSafeNetSession(req: Request) {
  const token = sessionToken(req);
  if (!token) return null;
  const [session] = await db.select().from(safeNetAuthSessions)
    .where(and(
      eq(safeNetAuthSessions.tokenHash, hashToken(token)),
      gt(safeNetAuthSessions.expiresAt, new Date()),
    )).limit(1);
  return session ?? null;
}

export function registerGoogleAuthRoutes(app: Express) {
  app.post("/api/google-auth/session", async (req, res) => {
    const idToken = typeof req.body?.idToken === "string" ? req.body.idToken : "";
    const native = req.body?.native === true;
    try {
      const identity = await verifyGoogleIdentityToken(idToken);
      if (!identity) return res.status(401).json({ message: "Google could not verify this sign-in." });
      const [existing] = await db.select().from(googleAuthIdentities)
        .where(eq(googleAuthIdentities.googleSubject, identity.subject)).limit(1);
      const canonicalUserId = existing?.canonicalUserId ??
        await resolveCanonicalUserId(identity.subject, identity.email);
      await db.insert(googleAuthIdentities).values({
        googleSubject: identity.subject,
        canonicalUserId,
        email: identity.email,
        name: identity.name,
        picture: identity.picture,
      }).onConflictDoUpdate({
        target: googleAuthIdentities.googleSubject,
        set: {
          email: identity.email,
          name: identity.name,
          picture: identity.picture,
          updatedAt: new Date(),
        },
      });
      const token = randomBytes(32).toString("base64url");
      await db.insert(safeNetAuthSessions).values({
        id: randomUUID(),
        tokenHash: hashToken(token),
        userId: canonicalUserId,
        email: identity.email,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      });
      if (native) {
        return res.json({ sessionToken: token, userId: canonicalUserId, email: identity.email, name: identity.name });
      }
      res.cookie(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" || Boolean(req.secure),
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_TTL_MS,
      });
      return res.json({ userId: canonicalUserId, email: identity.email, name: identity.name });
    } catch (error) {
      console.error("Google sign-in failed.", error instanceof Error ? error.message : "unknown error");
      return res.status(401).json({ message: "Google sign-in could not be completed. Try again." });
    }
  });

  app.post("/api/google-auth/sign-out", async (req, res) => {
    const token = sessionToken(req);
    if (token) {
      await db.delete(safeNetAuthSessions)
        .where(eq(safeNetAuthSessions.tokenHash, hashToken(token)));
    }
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", path: "/" });
    return res.status(204).end();
  });
}
