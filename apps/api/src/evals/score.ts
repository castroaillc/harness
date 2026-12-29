import { spawnSync } from "node:child_process";
import type { EvaluationResult } from "langsmith/evaluation";
import type { Expected } from "./blender-cases.js";

export type Reply = { answer: string; toolCalls: { name: string; input: unknown }[] };

const codeTool = "execute_blender_code";

/** Says what is wrong with the code, without running it. */
function findCodeProblem(code: string): string | undefined {
    // -I keeps Python from loading anything from the current folder
    const check = "import ast, sys; ast.parse(sys.stdin.read())";
    const { status, stderr, error } = spawnSync("python3", ["-I", "-c", check], { input: code, encoding: "utf8" });
    if (error) throw new Error("The evals need python3 to check code", { cause: error });
    if (status !== 0) return stderr.trim().split("\n").at(-1);
    if (/^\s*result\s*=\s*f?["'\d[]/m.test(code)) return "result has to be a dict";
    return undefined;
}

/** Scores a reply from its text and tool calls. `passed` is true only when every other score is. */
export function score({ answer, toolCalls }: Reply, expected: Expected): EvaluationResult[] {
    const names = toolCalls.map((call) => call.name);
    const code = toolCalls
        .filter((call) => call.name === codeTool)
        .map((call) => String((call.input as { code?: unknown } | undefined)?.code ?? ""));

    const scores: EvaluationResult[] = [];
    const add = (key: string, problem: string | false | undefined) =>
        scores.push({ key, score: !problem, ...(problem && { comment: problem }) });
    const addPatterns = (key: string, patterns: string[], text: string) => {
        const missing = patterns.filter((pattern) => !new RegExp(pattern, "i").test(text));
        add(key, missing.length > 0 && `Missing: ${missing.join(", ")}`);
    };

    if (expected.runsCode !== undefined) {
        const asked = code.length > 0;
        add("asks_to_run_code", asked !== expected.runsCode && (asked ? "Wanted to run code" : "Didn't run code"));
    }
    if (expected.tools) {
        const missing = expected.tools.filter((tool) => !names.includes(tool));
        add("right_tools", missing.length > 0 && `Not used: ${missing.join(", ")}`);
    }
    if (code.length > 0) add("valid_code", code.map(findCodeProblem).find(Boolean));
    if (expected.code) addPatterns("code_matches", expected.code, code.join("\n"));
    if (expected.answer) addPatterns("answer_matches", expected.answer, answer);
    add("passed", scores.some((result) => !result.score) && "See the other scores");
    return scores;
}
