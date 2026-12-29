import { Router } from "express";
import { authContext } from "../middleware/auth.js";
import { llmRouter } from "./llm.js";
import { meRouter } from "./me.js";
import { voiceRouter } from "./voice.js";

export const apiRouter: Router = Router();

// Every route below can read req.auth
apiRouter.use(authContext);

apiRouter.use("/llm", llmRouter);
apiRouter.use("/me", meRouter);
apiRouter.use("/voice", voiceRouter);
