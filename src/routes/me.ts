import { Router } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { z } from "zod";
import { auth } from "../lib/auth.js";
import { parseInput } from "../lib/http.js";
import { getAuth, requireAuth } from "../middleware/auth.js";

export const meRouter: Router = Router();

meRouter.use(requireAuth);

meRouter.get("/", (req, res) => {
    res.json({ user: getAuth(req).user });
});

const updateMeSchema = z.strictObject({
    name: z.string().trim().min(1).max(100),
});

meRouter.patch("/", async (req, res) => {
    const { user } = getAuth(req);
    const { name } = parseInput(updateMeSchema, req.body);

    await auth.api.updateUser({ body: { name }, headers: fromNodeHeaders(req.headers) });
    req.log.info("Profile updated");

    res.json({ user: { ...user, name } });
});
