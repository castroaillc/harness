import express, { type Express } from "express";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./lib/auth.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import { apiRouter } from "./routes/index.js";

export const app: Express = express();

app.use(requestLogger);

// Mounted before express.json(), as Better Auth recommends, so it reads the request body itself
app.all('/api/auth/{*any}', toNodeHandler(auth));

app.use(express.json());

app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
});

app.use("/api", apiRouter);

// Keep these last
app.use(notFound);
app.use(errorHandler);
