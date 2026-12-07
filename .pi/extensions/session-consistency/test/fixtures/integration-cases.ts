export const normalFlow = {
	path: "profile.txt",
	before: "alpha\n",
	after: "beta\n",
};

export const resumeFlow = {
	path: "handoff.txt",
	before: "启动命令：npm run demo -- --profile river-old\n",
	after: "启动命令：npm run demo -- --profile river-new\n",
};

export const rollbackConflictFlow = {
	path: "demo.txt",
	before: "alpha\n",
	after: "beta\n",
	external: "gamma\n",
};

export const emptySessionFlow = {
	expectedPanel: "本会话没有读取或写入文件。",
};
