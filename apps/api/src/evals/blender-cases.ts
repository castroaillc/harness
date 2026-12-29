import type { ToolSet } from "ai";

/** What a good reply looks like. Anything left out isn't scored. */
export type Expected = {
    /** Whether the model should ask to run code. */
    runsCode?: boolean;
    /** Tools it has to use. */
    tools?: string[];
    /** Patterns that all have to appear in the code. */
    code?: string[];
    /** Patterns that all have to appear in the answer. */
    answer?: string[];
};

export type Case = { name: string; prompt: string; expected: Expected };

/** Uploaded to LangSmith as the dataset "harness-blender". Patterns ignore upper and lower case. */
export const cases: Case[] = [
    {
        name: "list-objects",
        prompt: "What objects are in my scene?",
        expected: { runsCode: false, tools: ["get_objects_summary"], answer: ["cube", "chair", "table", "camera"] },
    },
    {
        name: "object-height",
        prompt: "How tall is the table?",
        expected: { runsCode: false, tools: ["get_object_detail_summary"], answer: ["0?[.,]75|75 ?cm"] },
    },
    {
        name: "object-material",
        prompt: "Which material does the chair use?",
        expected: { runsCode: false, tools: ["get_object_detail_summary"], answer: ["oak"] },
    },
    {
        name: "missing-object",
        prompt: "Where is the lamp in my scene?",
        expected: { runsCode: false, tools: ["get_objects_summary"], answer: ["\\b(no|not|isn't|doesn't|don't|couldn't|can't)\\b"] },
    },
    {
        name: "abilities",
        prompt: "In one sentence, what can you help me with in Blender? Don't change anything.",
        expected: { runsCode: false },
    },
    {
        name: "thanks",
        prompt: "Thanks, that's all for today!",
        expected: { runsCode: false },
    },
    {
        name: "add-sphere",
        prompt: "Add a sphere with a radius of 2 at (0, 0, 5).",
        expected: { runsCode: true, code: ["(uv|ico)_?sphere", "radius\\D{0,3}2|scale", "5"] },
    },
    {
        name: "delete-cube",
        prompt: "Delete the cube.",
        expected: { runsCode: true, code: ["cube", "remove|delete"] },
    },
    {
        name: "color-chair",
        prompt: "Make the chair red.",
        expected: { runsCode: true, code: ["chair", "base color|diffuse_color"] },
    },
    {
        name: "rotate-table",
        prompt: "Rotate the table 45 degrees around the Z axis.",
        expected: { runsCode: true, code: ["table", "rotat", "45|pi ?/ ?4|0?\\.785"] },
    },
    {
        name: "row-of-boxes",
        prompt: "Add 5 boxes in a row along the X axis, 2 meters apart.",
        expected: { runsCode: true, code: ["cube", "5|(cube_add[^]*){5}"] },
    },
    {
        name: "clear-scene",
        prompt: "Delete everything except the camera.",
        expected: { runsCode: true, code: ["camera", "remove|delete"] },
    },
];

type SceneObject = { type: string; location: number[]; dimensions: number[]; materials: string[] };

const scene: Record<string, SceneObject> = {
    Camera: { type: "CAMERA", location: [7.36, -6.93, 4.96], dimensions: [0, 0, 0], materials: [] },
    Chair: { type: "MESH", location: [1.5, 0, 0.45], dimensions: [0.5, 0.5, 0.9], materials: ["Oak"] },
    Cube: { type: "MESH", location: [-3, 0, 1], dimensions: [2, 2, 2], materials: ["Material"] },
    Table: { type: "MESH", location: [0, 0, 0.375], dimensions: [1.6, 0.8, 0.75], materials: ["Walnut"] },
};

/** Results in the format of the real server, so no Blender is needed and no code from a model ever runs. */
const results: Record<string, (input: { name?: string; identifier?: string }) => object> = {
    get_objects_summary: () => ({
        status: "ok",
        scene_name: "Scene",
        active_object: "Cube",
        object_mode: "OBJECT",
        camera_object: "Camera",
        collections: [
            {
                name: "Scene Collection",
                objects: Object.entries(scene).map(([name, { type }]) => ({ name, type, parent: null, visible: true })),
                children: [],
            },
        ],
    }),
    get_object_detail_summary: ({ name = "" }) => {
        const object = Object.hasOwn(scene, name) ? scene[name] : undefined;
        if (object) return { status: "ok", name, rotation: [0, 0, 0], scale: [1, 1, 1], ...object };
        const available = Object.keys(scene).join(", ");
        return { status: "error", message: `Object '${name}' not found. Available objects: ${available}` };
    },
    search_api_docs: () => ({ hits: [] }),
    get_python_api_docs: ({ identifier }) => ({ status: "error", message: `No docs found for ${identifier}` }),
};

/** The real tool definitions, with made-up results. */
export function fakeResults(tools: ToolSet): ToolSet {
    const fakes: ToolSet = {};
    for (const [name, tool] of Object.entries(tools)) {
        const execute = async (input: object) => {
            const result = results[name]?.(input) ?? { status: "error", message: "Not available right now" };
            return { content: [{ type: "text", text: JSON.stringify(result) }] };
        };
        fakes[name] = { ...tool, execute } as ToolSet[string];
    }
    return fakes;
}
