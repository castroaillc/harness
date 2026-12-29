import type { Client } from "langsmith";
import type { Example } from "langsmith/schemas";
import { expect, it, vi } from "vitest";
import { cases, fakeResults, type Case } from "./blender-cases.js";
import { syncDataset, toExamples } from "./dataset.js";
import { score, type Reply } from "./score.js";

const runCode = (code: string): Reply => ({
    answer: "",
    toolCalls: [{ name: "execute_blender_code", input: { code } }],
});
const failures = (...args: Parameters<typeof score>) =>
    score(...args).flatMap((result) => (result.score || result.key === "passed" ? [] : [result.key]));

it("passes a good reply and explains a bad one", () => {
    const expected = { runsCode: true, code: ["cube", "remove"] };
    const good = score(runCode('bpy.data.objects.remove(bpy.data.objects["Cube"])\nresult = {"ok": True}'), expected);
    expect(good.every((result) => result.score)).toBe(true);
    expect(good.at(-1)?.key).toBe("passed");

    const bad = score({ answer: "Done, I deleted it!", toolCalls: [] }, expected);
    expect(bad.find(({ key }) => key === "asks_to_run_code")).toMatchObject({ score: false, comment: "Didn't run code" });
    expect(bad.at(-1)).toMatchObject({ key: "passed", score: false });
});

it("finds code that can't work, without running it", () => {
    expect(failures(runCode("for x in range(3) print(x)"), {})).toEqual(["valid_code"]);
    expect(failures(runCode('result = "done"'), {})).toEqual(["valid_code"]);
    expect(failures(runCode('raise SystemExit(1)\nresult = {"a": "b"}'), {})).toEqual([]);
});

it("scores tools, answers and code nobody asked for", () => {
    const expected = { runsCode: false, tools: ["get_objects_summary"], answer: ["chair"] };
    const look = { name: "get_objects_summary", input: {} };
    expect(failures({ answer: "A Chair.", toolCalls: [look] }, expected)).toEqual([]);
    expect(failures({ answer: "A lamp.", toolCalls: [] }, expected)).toEqual(["right_tools", "answer_matches"]);
    expect(failures({ ...runCode("x = 1"), answer: "Chair" }, { runsCode: false })).toEqual(["asks_to_run_code"]);
});

it("replaces every tool's action, including ones it has no result for", async () => {
    const real = vi.fn();
    const tools = fakeResults({ get_objects_summary: { execute: real }, execute_blender_code: { execute: real } } as never);
    for (const tool of Object.values(tools)) await tool.execute?.({}, {} as never);
    expect(real).not.toHaveBeenCalled();
});

it("syncs changes and leaves examples added in LangSmith alone", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const store = new Map<string, Example>();
    const fromTrace = { id: "from-trace", inputs: { prompt: "hi" }, outputs: {}, runs: [], created_at: "", dataset_id: id };
    store.set(fromTrace.id, fromTrace);
    const save = vi.fn(async (examples: Example[]) => {
        for (const example of examples) store.set(example.id, { ...store.get(example.id), ...example });
    });
    const client = {
        hasDataset: async () => true,
        readDataset: async () => ({ id }),
        listExamples: async function* () {
            yield* [...store.values()];
        },
        createExamples: save,
        updateExamples: save,
        deleteExample: async (exampleId: string) => void store.delete(exampleId),
    } as unknown as Client;

    const [first, second] = cases as [Case, Case];
    await syncDataset(client, [first, second]);
    expect(store.size).toBe(3);

    save.mockClear();
    await syncDataset(client, [first, second]);
    expect(save).not.toHaveBeenCalled();

    await syncDataset(client, [{ ...first, prompt: "Changed" }]);
    expect(store.size).toBe(2);
    expect(store.get(toExamples([first], id)[0]!.id)?.inputs).toEqual({ prompt: "Changed" });
    expect(store.has(fromTrace.id)).toBe(true);
});
