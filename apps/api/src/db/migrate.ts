// Brings the database up to date when the production container starts. In development, use db:migrate.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { logger } from "../lib/logger.js";
import { db, pool } from "./index.js";

await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
await pool.end();
logger.info("Database is up to date");
