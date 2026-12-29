import { app } from "./app.js";
import { env } from "./lib/env.js";
import { logger } from "./lib/logger.js";

app.listen(env.PORT, (error) => {
    if (error) throw error;
    logger.info(`Server listening on http://localhost:${env.PORT}`);
});
