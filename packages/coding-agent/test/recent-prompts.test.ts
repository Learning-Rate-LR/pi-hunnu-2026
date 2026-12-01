import { describe, expect, it } from "vitest";
import { collectRecentPrompts, parseRecentLimit } from "../examples/extensions/recent-prompts.ts";

describe("recent-prompts extension", () => {
	it("collects the newest user prompts first and skips non-user entries", () => {
		const entries = [
			{ type: "message", message: { role: "user", content: "first" } },
			{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "reply" }] } },
			{ type: "message", message: { role: "user", content: [{ type: "text", text: "second" }] } },
			{ type: "message", message: { role: "user", content: "third\nline" } },
		];

		expect(collectRecentPrompts(entries, 2)).toEqual(["third line", "second"]);
	});

	it("returns an empty list for a session without user prompts", () => {
		expect(collectRecentPrompts([], 3)).toEqual([]);
	});

	it("validates the requested count", () => {
		expect(parseRecentLimit("")).toBe(3);
		expect(parseRecentLimit("5")).toBe(5);
		expect(parseRecentLimit("0")).toBeUndefined();
		expect(parseRecentLimit("11")).toBeUndefined();
		expect(parseRecentLimit("abc")).toBeUndefined();
	});
});
