import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "./crypto.js";

describe("encrypt and decrypt", () => {
    it("round-trips without exposing the secret", () => {
        const encrypted = encrypt("sk-secret-é", "row-1");
        expect(encrypted).not.toContain("sk-secret");
        expect(decrypt(encrypted, "row-1")).toBe("sk-secret-é");
    });

    it("gives a different result each time", () => {
        expect(encrypt("same", "row-1")).not.toBe(encrypt("same", "row-1"));
    });

    it("rejects a value moved to another row", () => {
        expect(() => decrypt(encrypt("secret", "row-1"), "row-2")).toThrow();
    });

    it("rejects a changed value", () => {
        const [iv, tag, data] = encrypt("secret", "row-1").split(".");
        const flipped = Buffer.from(data!, "base64");
        flipped[0]! ^= 1;
        expect(() => decrypt([iv, tag, flipped.toString("base64")].join("."), "row-1")).toThrow();
    });
});
