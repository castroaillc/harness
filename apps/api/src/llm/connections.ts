import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { llmConnection } from "../db/schema.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { HttpError } from "../lib/http.js";
import { isAvailable, type ProviderSettings } from "./providers.js";

type ConnectionRow = typeof llmConnection.$inferSelect;

/** The version that is safe to send to the client. */
export function toPublicConnection(row: ConnectionRow) {
    const { id, name, provider, baseUrl, model, isDefault } = row;
    return { id, name, provider, baseUrl, model, isDefault, hasApiKey: row.encryptedApiKey !== null };
}

/** Decrypts the API key, ready to call the provider. */
export function toSettings(row: ConnectionRow): ProviderSettings {
    if (!isAvailable(row.provider)) {
        throw new HttpError(403, "Local and custom models are turned off on this server");
    }
    let apiKey: string | null = null;
    if (row.encryptedApiKey) {
        try {
            apiKey = decrypt(row.encryptedApiKey, row.id);
        } catch {
            throw new HttpError(409, "The saved API key can't be read any more. Enter it again in Models.");
        }
    }
    return { provider: row.provider, baseUrl: row.baseUrl, apiKey };
}

export function listConnections(userId: string): Promise<ConnectionRow[]> {
    return db
        .select()
        .from(llmConnection)
        .where(eq(llmConnection.userId, userId))
        .orderBy(desc(llmConnection.isDefault), desc(llmConnection.createdAt));
}

const ownedBy = (userId: string, id: string) => and(eq(llmConnection.id, id), eq(llmConnection.userId, userId));

export async function getConnection(userId: string, id: string): Promise<ConnectionRow> {
    const [row] = await db.select().from(llmConnection).where(ownedBy(userId, id));
    if (!row) throw new HttpError(404, "Model connection not found");
    return row;
}

/** The user's first connection becomes the default. */
export async function createConnection(
    userId: string,
    input: ProviderSettings & { name: string; model: string },
): Promise<ConnectionRow> {
    const { apiKey, ...values } = input;
    const id = randomUUID();
    const isDefault = (await listConnections(userId)).length === 0;
    const [row] = await db
        .insert(llmConnection)
        .values({ ...values, id, userId, isDefault, encryptedApiKey: apiKey ? encrypt(apiKey, id) : null })
        .returning();
    return row!;
}

export async function updateConnection(
    userId: string,
    id: string,
    input: { name?: string | undefined; model?: string | undefined; apiKey?: string | undefined; isDefault?: true | undefined },
): Promise<ConnectionRow> {
    await getConnection(userId, id);
    const { apiKey, ...values } = input;
    return db.transaction(async (tx) => {
        if (input.isDefault) {
            await tx
                .update(llmConnection)
                .set({ isDefault: false })
                .where(and(eq(llmConnection.userId, userId), eq(llmConnection.isDefault, true)));
        }
        const [row] = await tx
            .update(llmConnection)
            .set({ ...values, ...(apiKey && { encryptedApiKey: encrypt(apiKey, id) }), updatedAt: new Date() })
            .where(ownedBy(userId, id))
            .returning();
        if (!row) throw new HttpError(404, "Model connection not found");
        return row;
    });
}

/** If the default is deleted, the newest remaining connection takes over. */
export async function deleteConnection(userId: string, id: string): Promise<void> {
    await db.transaction(async (tx) => {
        const [deleted] = await tx.delete(llmConnection).where(ownedBy(userId, id)).returning();
        if (!deleted) throw new HttpError(404, "Model connection not found");
        if (!deleted.isDefault) return;
        const [next] = await tx
            .select({ id: llmConnection.id })
            .from(llmConnection)
            .where(eq(llmConnection.userId, userId))
            .orderBy(desc(llmConnection.createdAt))
            .limit(1);
        if (next) await tx.update(llmConnection).set({ isDefault: true }).where(eq(llmConnection.id, next.id));
    });
}
