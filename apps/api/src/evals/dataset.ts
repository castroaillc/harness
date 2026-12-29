import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Client } from "langsmith";
import type { Example } from "langsmith/schemas";
import type { Case } from "./blender-cases.js";

export const datasetName = "harness-blender";

/** The same case always gets the same ID in a dataset, so changes update it instead of adding a copy. */
function getExampleId(datasetId: string, name: string): string {
    const hex = createHash("sha256").update(`${datasetId}:${name}`).digest("hex");
    // Laid out as a version 8 UUID, the kind meant for custom schemes
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The cases as examples, for running without LangSmith. */
export function toExamples(cases: Case[], datasetId = "00000000-0000-4000-8000-000000000000"): Example[] {
    return cases.map(({ name, prompt, expected }) => ({
        id: getExampleId(datasetId, name),
        dataset_id: datasetId,
        created_at: new Date().toISOString(),
        inputs: { prompt },
        outputs: expected,
        metadata: { case: name },
        runs: [],
    }));
}

/**
 * Makes the LangSmith dataset match the cases in this repo. Examples added in LangSmith, for example from a trace,
 * have no `case` in their metadata and are left alone.
 */
export async function syncDataset(client: Client, cases: Case[]): Promise<void> {
    const dataset = (await client.hasDataset({ datasetName }))
        ? await client.readDataset({ datasetName })
        : await client.createDataset(datasetName, { description: "Blender requests. Synced from the harness repo." });

    const existing = new Map<string, Example>();
    for await (const example of client.listExamples({ datasetId: dataset.id })) existing.set(example.id, example);

    const wanted = toExamples(cases, dataset.id);
    const added = wanted.filter(({ id }) => !existing.has(id));
    const changed = wanted.filter(({ id, inputs, outputs }) => {
        const old = existing.get(id);
        return old && !(isDeepStrictEqual(old.inputs, inputs) && isDeepStrictEqual(old.outputs, outputs));
    });
    const wantedIds = new Set(wanted.map(({ id }) => id));
    const removed = [...existing.values()].filter(({ id, metadata }) => metadata?.case && !wantedIds.has(id));

    if (added.length > 0) {
        await client.createExamples(
            added.map(({ id, inputs, outputs, metadata }) => ({
                id,
                dataset_id: dataset.id,
                inputs,
                outputs: outputs ?? {},
                metadata: metadata ?? {},
            })),
        );
    }
    if (changed.length > 0) {
        await client.updateExamples(
            changed.map(({ id, inputs, outputs }) => ({ id, dataset_id: dataset.id, inputs, outputs: outputs ?? {} })),
        );
    }
    for (const { id } of removed) await client.deleteExample(id);
}
