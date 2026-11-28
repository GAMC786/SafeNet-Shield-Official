import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt } from "drizzle-orm";
import { authUserLinks, safeNetAuthSessions } from "@shared/schema";
import { db } from "./db";

type AuthenticatedRequest = Request & {
  canonicalUserId?: string;
  safeNetEmail?: string;
};

function requestSessionToken(req: Request) {
  const bearer = req.get("authorization")?.match(/^Bearer\s+([A-Za-z0-9_-]{40,128})$/i)?.[1];
  if (bearer) return bearer;
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith("safenet_session="));
  if (!cookie) return "";
  try {
    return decodeURIComponent(cookie.slice("safenet_session=".length));
  } catch {
    return "";
  }
}

export async function resolveCanonicalUserId(subject: string, email: string) {
  const matches = await db
    .select({
      canonicalUserId: authUserLinks.canonicalUserId,
      verifiedEmail: authUserLinks.verifiedEmail,
    })
    .from(authUserLinks)
    .where(eq(authUserLinks.verifiedEmail, email.trim().toLowerCase()))
    .limit(2);
  if (matches.length > 1) {
    throw Object.assign(new Error("This email matches multiple SafeNet accounts. Contact support to link them safely."), {
      statusCode: 409,
    });
  }
  return matches[0]?.canonicalUserId ?? subject;
}

export async function safeNetSessionMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const token = requestSessionToken(req);
    if (!token) return next();
    const [session] = await db.select().from(safeNetAuthSessions)
      .where(and(
        eq(safeNetAuthSessions.tokenHash, createHash("sha256").update(token).digest("hex")),
        gt(safeNetAuthSessions.expiresAt, new Date()),
      ))
      .limit(1);
    if (session) {
      const authReq = req as AuthenticatedRequest;
      authReq.canonicalUserId = session.userId;
      authReq.safeNetEmail = session.email;
    }
  } catch {
    // Invalid, expired, or unavailable sessions remain unauthenticated.
  }
  return next();
}

export function getRequestUserId(req: Request): string | null {
  return (req as AuthenticatedRequest).canonicalUserId ?? null;
}

export function getRequestUserEmail(req: Request): string | null {
  return (req as AuthenticatedRequest).safeNetEmail ?? null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!getRequestUserId(req)) {
    return res.status(401).json({ message: "Sign in is required to continue." });
  }
  return next();
}
