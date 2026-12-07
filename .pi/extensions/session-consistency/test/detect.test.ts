import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { classifyDrift, diffStat, fingerprintFile, MAX_FINGERPRINT_BYTES } from "../detect.ts";
import type { ReadFingerprint } from "../types.ts";

function tempDir(t: TestContext): string {
	const dir = mkdtempSync(join(tmpdir(), "consistency-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function readFp(path: string, hash: string, at = 1): ReadFingerprint {
	return { path, hash, size: 1, at, toolCallId: "c1" };
}

test("fingerprintFile：文件不存在返回 null", (t) => {
	assert.equal(fingerprintFile(join(tempDir(t), "missing.txt")), null);
});

test("fingerprintFile：普通文本返回 SHA-256 与字节数", (t) => {
	const dir = tempDir(t);
	const file = join(dir, "a.txt");
	writeFileSync(file, "abc", "utf8");
	const fp = fingerprintFile(file);
	assert.ok(fp);
	assert.equal(fp.hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
	assert.equal(fp.size, 3);
});

test("fingerprintFile：含 NUL 或无效 UTF-8 返回 null", (t) => {
	const dir = tempDir(t);
	const file = join(dir, "bin.dat");
	writeFileSync(file, Buffer.from([0x00, 0x01, 0x02]));
	assert.equal(fingerprintFile(file), null);
	writeFileSync(file, Buffer.from([0xff, 0xfe, 0xfd]));
	assert.equal(fingerprintFile(file), null);
});

test("fingerprintFile：恰好 2 MiB 可计算，超限返回 null", (t) => {
	const dir = tempDir(t);
	const file = join(dir, "big.txt");
	writeFileSync(file, "a".repeat(MAX_FINGERPRINT_BYTES));
	assert.equal(fingerprintFile(file)?.size, MAX_FINGERPRINT_BYTES);
	writeFileSync(file, "a".repeat(MAX_FINGERPRINT_BYTES + 1));
	assert.equal(fingerprintFile(file), null);
});

test("diffStat：新建文件按行数计新增", () => {
	assert.deepEqual(diffStat(null, "a\nb\n"), { added: 2, removed: 0 });
});

test("diffStat：写空内容按行数计删除", () => {
	assert.deepEqual(diffStat("a\nb\n", null), { added: 0, removed: 2 });
	assert.deepEqual(diffStat("a\nb\n", ""), { added: 0, removed: 2 });
});

test("diffStat：改一行返回 +1 −1", () => {
	assert.deepEqual(diffStat("a\nb\nc\n", "a\nB\nc\n"), { added: 1, removed: 1 });
});

test("diffStat：内容不变返回 +0 −0", () => {
	assert.deepEqual(diffStat("a\nb\n", "a\nb\n"), { added: 0, removed: 0 });
	assert.deepEqual(diffStat("a\r\nb\r\n", "a\nb"), { added: 0, removed: 0 });
});

test("classifyDrift：变化优先，各组按读取时间倒序", (t) => {
	const dir = tempDir(t);
	const keep = join(dir, "keep.txt");
	const changed = join(dir, "changed.txt");
	const deleted = join(dir, "deleted.txt");
	writeFileSync(keep, "same", "utf8");
	writeFileSync(changed, "old", "utf8");
	writeFileSync(deleted, "removed", "utf8");
	const keepFp = fingerprintFile(keep);
	const changedFp = fingerprintFile(changed);
	const deletedFp = fingerprintFile(deleted);
	assert.ok(keepFp && changedFp && deletedFp);

	writeFileSync(changed, "new", "utf8");
	rmSync(deleted);
	writeFileSync(join(dir, "newer.txt"), "new", "utf8");
	writeFileSync(join(dir, "skip.dat"), Buffer.from([0]));

	const drift = classifyDrift(
		[
			readFp("keep.txt", keepFp.hash, 5),
			readFp("changed.txt", changedFp.hash, 2),
			readFp("deleted.txt", deletedFp.hash, 1),
			readFp("newer.txt", changedFp.hash, 3),
			readFp("skip.dat", changedFp.hash, 4),
		],
		dir,
	);
	assert.deepEqual(drift.map(({ path, kind }) => [path, kind]), [
		["newer.txt", "read-changed"],
		["changed.txt", "read-changed"],
		["deleted.txt", "read-deleted"],
		["keep.txt", "read-unchanged"],
	]);
});

test("classifyDrift：两组性能样本均在 2 秒内完成", (t) => {
	for (const { count, kib } of [{ count: 200, kib: 4 }, { count: 500, kib: 200 }]) {
		const dir = tempDir(t);
		const reads: ReadFingerprint[] = [];
		const content = "x".repeat(kib * 1024);
		for (let i = 0; i < count; i += 1) {
			const name = `f${i}.txt`;
			const file = join(dir, name);
			writeFileSync(file, content, "utf8");
			const fp = fingerprintFile(file);
			assert.ok(fp);
			reads.push({ ...readFp(name, fp.hash), size: fp.size });
		}
		// 只统计比对耗时，样本生成和初始指纹读取在计时窗口之外。
		const start = performance.now();
		const drift = classifyDrift(reads, dir);
		const elapsed = performance.now() - start;
		const sample = `${count} 个 ${kib} KiB 文件`;
		console.log(`classifyDrift 比对 ${sample}耗时 ${elapsed.toFixed(1)}ms`);
		assert.equal(drift.length, count);
		assert.ok(drift.every(({ kind }) => kind === "read-unchanged"));
		assert.ok(elapsed < 2000, `${sample}应在 2 秒内比对完成，实际 ${elapsed.toFixed(1)}ms`);
	}
});
