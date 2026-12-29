import { app } from "./app.js";
import { env } from "./lib/env.js";
import { logger } from "./lib/logger.js";
import { exportTelemetry } from "./lib/telemetry.js";

exportTelemetry();

const server = app.listen(env.PORT, (error) => {
    if (error) throw error;
    logger.info(`Server listening on http://localhost:${env.PORT}`);
});

// The web app's proxy reuses connections. With the default of 5 seconds, this server sometimes closed one
// just as a request was being sent on it, and the request failed.
server.keepAliveTimeout = 65_000;
