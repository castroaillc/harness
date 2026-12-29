import { sql } from "drizzle-orm";
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { ProviderId } from "../llm/providers.js";
import { user } from "./auth-schema.js";

/** A model a user has set up: which provider, how to reach it, and which model to use. */
export const llmConnection = pgTable(
    "llm_connection",
    {
        id: uuid("id").primaryKey(),
        userId: text("user_id")
            .notNull()
            .references(() => user.id, { onDelete: "cascade" }),
        name: text("name").notNull(),
        provider: text("provider").$type<ProviderId>().notNull(),
        /** Only for local and custom providers. */
        baseUrl: text("base_url"),
        /** Encrypted by lib/crypto.ts. Never send this to the client. */
        encryptedApiKey: text("encrypted_api_key"),
        model: text("model").notNull(),
        isDefault: boolean("is_default").default(false).notNull(),
        createdAt: timestamp("created_at").defaultNow().notNull(),
        updatedAt: timestamp("updated_at")
            .defaultNow()
            .$onUpdate(() => new Date())
            .notNull(),
    },
    (table) => [
        index("llm_connection_user_id_idx").on(table.userId),
        uniqueIndex("llm_connection_one_default_idx").on(table.userId).where(sql`${table.isDefault}`),
    ],
);
