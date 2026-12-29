import type { Request, RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../lib/auth.js";
import { HttpError } from "../lib/http.js";

export type AuthContext = typeof auth.$Infer.Session;

declare global {
    namespace Express {
        interface Request {
            /** Set by `authContext`; null when not signed in. */
            auth?: AuthContext | null;
        }
    }
}

/** Loads the current session into `req.auth`. Lets signed-out requests through. */
export const authContext: RequestHandler = async (req, _res, next) => {
    req.auth = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (req.auth) req.log.setBindings({ userId: req.auth.user.id });
    next();
};

/** Rejects signed-out requests with 401. Use after `authContext`. */
export const requireAuth: RequestHandler = (req, _res, next) => {
    getAuth(req);
    next();
};

/** Returns the signed-in user and session, or throws a 401. */
export function getAuth(req: Request): AuthContext {
    if (!req.auth) throw new HttpError(401, "Unauthorized");
    return req.auth;
}
