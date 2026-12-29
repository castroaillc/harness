import { Router } from "express";
import { authContext } from "../middleware/auth.js";
import { meRouter } from "./me.js";

export const apiRouter: Router = Router();

// Every route below can read req.auth
apiRouter.use(authContext);

apiRouter.use("/me", meRouter);
