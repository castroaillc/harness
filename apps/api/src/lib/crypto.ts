import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "./env.js";

const algorithm = "aes-256-gcm";
const key = Buffer.from(env.ENCRYPTION_KEY, "base64");

/** Encrypts a secret. `context` (such as a row ID) must be the same when decrypting. */
export function encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(algorithm, key, iv).setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(".");
}

/** Throws if the value was changed, or encrypted with another key or context. */
export function decrypt(encrypted: string, context: string): string {
    const [iv, tag, data] = encrypted.split(".").map((part) => Buffer.from(part, "base64"));
    if (!iv || !tag || !data) throw new Error("Malformed encrypted value");
    const decipher = createDecipheriv(algorithm, key, iv, { authTagLength: 16 })
        .setAAD(Buffer.from(context))
        .setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
