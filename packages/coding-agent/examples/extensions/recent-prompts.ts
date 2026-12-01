/**
 * Recent prompts extension.
 *
 * Shows the most recent user prompts without opening the full session tree.
 *
 * Usage: /recent [count]
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 10;

type SessionEntryLike = {
	type?: string;
	message?: {
		role?: string;
		content?: unknown;
	};
};

function contentToText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";

	return content
		.filter(
			(part): part is { type: "text"; text: string } =>
				typeof part === "object" &&
				part !== null &&
				"type" in part &&
				part.type === "text" &&
				"text" in part &&
				typeof part.text === "string",
		)
		.map((part) => part.text)
		.join(" ");
}

function compactText(text: string, maxLength = 100): string {
	const compact = text.replace(/\s+/g, " ").trim();
	return compact.length > maxLength ? `${compact.slice(0, maxLength - 1)}...` : compact;
}

export function collectRecentPrompts(entries: readonly SessionEntryLike[], limit: number): string[] {
	const prompts: string[] = [];

	for (let index = entries.length - 1; index >= 0 && prompts.length < limit; index--) {
		const entry = entries[index];
		if (entry?.type !== "message" || entry.message?.role !== "user") continue;

		const text = compactText(contentToText(entry.message.content));
		if (text) prompts.push(text);
	}

	return prompts;
}

export function parseRecentLimit(args: string): number | undefined {
	const trimmed = args.trim();
	if (!trimmed) return DEFAULT_LIMIT;

	const value = Number(trimmed);
	if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) return undefined;
	return value;
}

export default function recentPromptsExtension(pi: ExtensionAPI) {
	pi.registerCommand("recent", {
		description: "Show recent user prompts (usage: /recent [1-10])",
		handler: async (args, ctx) => {
			const limit = parseRecentLimit(args);
			if (limit === undefined) {
				ctx.ui.notify(`Usage: /recent [1-${MAX_LIMIT}]`, "warning");
				return;
			}

			const prompts = collectRecentPrompts(ctx.sessionManager.getEntries(), limit);
			if (prompts.length === 0) {
				ctx.ui.notify("No user prompts in this session", "warning");
				return;
			}

			const lines = prompts.map((prompt, index) => `${index + 1}. ${prompt}`);
			ctx.ui.notify(`Recent user prompts (${prompts.length}):\n${lines.join("\n")}`, "info");
		},
	});
}
