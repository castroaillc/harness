import { afterEach, expect, it } from "vitest";
import { env } from "../lib/env.js";
import { reachable } from "./providers.js";

afterEach(() => {
    env.HOST_MACHINE = undefined;
});

it("leaves addresses alone outside a container", () => {
    expect(reachable("http://localhost:11434/v1")).toBe("http://localhost:11434/v1");
});

it("points this machine's addresses at the host from inside a container", () => {
    env.HOST_MACHINE = "host.docker.internal";
    expect(reachable("http://localhost:11434/v1")).toBe("http://host.docker.internal:11434/v1");
    expect(reachable("http://127.0.0.1:1234")).toBe("http://host.docker.internal:1234");
    expect(reachable("http://[::1]:1234/v1")).toBe("http://host.docker.internal:1234/v1");
    for (const url of ["http://localhost.example.com/v1", "https://api.example.com/localhost", "http://192.168.1.5:11434/v1"]) {
        expect(reachable(url)).toBe(url);
    }
});
