import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { llmConnection } from "../db/schema.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { env } from "../lib/env.js";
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
    // The address differs between production and development, which share a database
    const baseUrl = row.provider === "docker" ? env.DOCKER_MODEL_URL : row.baseUrl;
    return { provider: row.provider, baseUrl, apiKey };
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

/** Always the same for a user, so that two requests at once can't add it twice. */
function dockerConnectionId(userId: string): string {
    const hash = createHash("sha256").update(`docker-model:${userId}`).digest("hex");
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Gives the user the model that docker-compose.yml runs, as their default. Later calls only keep the model up to date,
 * so the user can choose another default.
 */
export async function ensureDockerConnection(userId: string): Promise<void> {
    const model = env.DOCKER_MODEL;
    if (!model) return;
    const id = dockerConnectionId(userId);
    const values = { name: `${model.split("/").at(-1)} (Docker)`, model };
    await db.transaction(async (tx) => {
        const added = await tx
            .insert(llmConnection)
            .values({ ...values, id, userId, provider: "docker" })
            .onConflictDoNothing()
            .returning();
        if (added.length === 0) {
            await tx.update(llmConnection).set(values).where(and(eq(llmConnection.id, id), ne(llmConnection.model, model)));
            return;
        }
        await tx
            .update(llmConnection)
            .set({ isDefault: false })
            .where(and(eq(llmConnection.userId, userId), eq(llmConnection.isDefault, true)));
        await tx.update(llmConnection).set({ isDefault: true }).where(eq(llmConnection.id, id));
    });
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
    if (env.DOCKER_MODEL && id === dockerConnectionId(userId)) {
        throw new HttpError(422, "This model comes with the app. To use another one, make that the default.");
    }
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
