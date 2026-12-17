import type { Request, Response, NextFunction } from "express";
import { verifyAccessToken } from "../lib/tokens.js";

export type AuthenticatedRequest = Request & { user?: { id: string; email: string } };

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, email: payload.email };
    next();
  } catch {
    res.status(401).json({ error: "unauthorized" });
  }
}

