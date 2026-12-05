import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { DriftItem, ReadFingerprint } from "./types.ts";

/**
 * 检测模块占位实现（T2 负责替换与补测试）。
 *
 * 当前实现覆盖需求文档 4.3 的判定条件与 5.4 的体积上限，
 * T2 的交付是在此基础上补齐边界用例、性能用例与 2 MB/二进制规则。
 */

/** 单文件指纹体积上限：超过则不再计算，面板标注为不可检测 */
export const MAX_FINGERPRINT_BYTES = 2 * 1024 * 1024;

export interface Fingerprint {
	hash: string;
	size: number;
}

/** 把任意路径归一化成相对 cwd 的正斜杠路径 */
export function normalizePath(cwd: string, target: string): string {
	const absolute = isAbsolute(target) ? target : resolve(cwd, target);
	return relative(cwd, absolute).split("\\").join("/");
}

/** 绝对路径 */
export function absolutePath(cwd: string, path: string): string {
	return isAbsolute(path) ? path : resolve(cwd, path);
}

/** 计算文件指纹；文件不存在、超过上限或含二进制内容时返回 null */
export function fingerprintFile(filePath: string): Fingerprint | null {
	if (!existsSync(filePath)) return null;
	let buffer: Buffer;
	try {
		buffer = readFileSync(filePath);
	} catch {
		return null;
	}
	if (buffer.length > MAX_FINGERPRINT_BYTES) return null;
	if (buffer.includes(0)) return null;
	return { hash: createHash("sha256").update(buffer).digest("hex"), size: buffer.length };
}

/** 读取文件文本；不存在返回 null，读失败返回 undefined 以便与"空文件"区分 */
export function readTextFile(filePath: string): string | null | undefined {
	if (!existsSync(filePath)) return null;
	try {
		return readFileSync(filePath, "utf8");
	} catch {
		return undefined;
	}
}

function splitLines(value: string | null): string[] {
	if (value === null) return [];
	if (value === "") return [];
	const lines = value.replace(/\r\n/g, "\n").split("\n");
	// 末尾换行不算多一行：文件以 \n 结尾时 split 会多出一个空串
	if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
	return lines;
}

/**
 * 行级增删统计。
 * before 为 null 表示新建文件，after 为 null 表示写入后文件不存在。
 */
export function diffStat(before: string | null, after: string | null): { added: number; removed: number } {
	const left = splitLines(before);
	const right = splitLines(after);
	if (left.length === 0) return { added: right.length, removed: 0 };
	if (right.length === 0) return { added: 0, removed: left.length };

	// 先裁掉公共前缀与后缀，减少 LCS 规模
	let start = 0;
	while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
	let leftEnd = left.length;
	let rightEnd = right.length;
	while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
		leftEnd -= 1;
		rightEnd -= 1;
	}

	const leftMid = left.slice(start, leftEnd);
	const rightMid = right.slice(start, rightEnd);
	if (leftMid.length === 0) return { added: rightMid.length, removed: 0 };
	if (rightMid.length === 0) return { added: 0, removed: leftMid.length };

	const common = lcsLength(leftMid, rightMid);
	return { added: rightMid.length - common, removed: leftMid.length - common };
}

function lcsLength(left: string[], right: string[]): number {
	// 规模过大时退化为"按行集合估算"，避免 O(n*m) 的内存占用
	if (left.length * right.length > 4_000_000) {
		const counter = new Map<string, number>();
		for (const line of left) counter.set(line, (counter.get(line) ?? 0) + 1);
		let hits = 0;
		for (const line of right) {
			const count = counter.get(line) ?? 0;
			if (count > 0) {
				counter.set(line, count - 1);
				hits += 1;
			}
		}
		return hits;
	}

	let previous = new Array<number>(right.length + 1).fill(0);
	let current = new Array<number>(right.length + 1).fill(0);
	for (let i = 1; i <= left.length; i += 1) {
		for (let j = 1; j <= right.length; j += 1) {
			current[j] = left[i - 1] === right[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
		}
		const swap = previous;
		previous = current;
		current = swap;
		current.fill(0);
	}
	return previous[right.length];
}

/** 把读指纹与磁盘现状比对，输出变化分类 */
export function classifyDrift(reads: readonly ReadFingerprint[], cwd: string): DriftItem[] {
	const items: DriftItem[] = [];
	for (const read of reads) {
		const target = absolutePath(cwd, read.path);
		if (!existsSync(target)) {
			items.push({ path: read.path, kind: "read-deleted", readAt: read.at });
			continue;
		}
		const current = fingerprintFile(target);
		if (!current) {
			// 无法计算指纹（超过上限或二进制）：按未变化处理，避免误报
			items.push({ path: read.path, kind: "read-unchanged", readAt: read.at });
			continue;
		}
		items.push({
			path: read.path,
			kind: current.hash === read.hash ? "read-unchanged" : "read-changed",
			readAt: read.at,
		});
	}
	return items.sort((a, b) => {
		if (a.kind !== b.kind) return a.kind === "read-unchanged" ? 1 : -1;
		return b.readAt - a.readAt;
	});
}
