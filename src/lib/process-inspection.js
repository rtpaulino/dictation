const fsp = require("node:fs/promises");

function clampText(value, maxLength = 200) {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }

  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength - 1)}...`
    : normalized;
}

function parseEnv(raw) {
  return raw
    .toString("utf8")
    .split("\u0000")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .reduce((result, entry) => {
      const separator = entry.indexOf("=");
      if (separator === -1) {
        return result;
      }

      result[entry.slice(0, separator)] = entry.slice(separator + 1);
      return result;
    }, {});
}

async function readProcEntry(pid) {
  try {
    const [status, cmdline, environ] = await Promise.all([
      fsp.readFile(`/proc/${pid}/status`, "utf8"),
      fsp.readFile(`/proc/${pid}/cmdline`),
      fsp.readFile(`/proc/${pid}/environ`),
    ]);

    return {
      pid: Number(pid),
      ppid: Number(status.match(/^PPid:\s+(\d+)$/m)?.[1] || "0"),
      name: status.match(/^Name:\s+(.+)$/m)?.[1]?.trim() || "",
      argv: cmdline
        .toString("utf8")
        .split("\u0000")
        .map((value) => value.trim())
        .filter(Boolean),
      environ: parseEnv(environ),
    };
  } catch (_error) {
    return null;
  }
}

async function readProcessTable() {
  const entries = await fsp.readdir("/proc", { withFileTypes: true });
  const pids = entries
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => entry.name);

  const table = new Map();
  const records = await Promise.all(pids.map((pid) => readProcEntry(pid)));
  for (const record of records) {
    if (record) {
      table.set(record.pid, record);
    }
  }

  return table;
}

function buildChildrenMap(processTable) {
  const childrenByPid = new Map();
  for (const processInfo of processTable.values()) {
    if (!childrenByPid.has(processInfo.ppid)) {
      childrenByPid.set(processInfo.ppid, []);
    }

    childrenByPid.get(processInfo.ppid).push(processInfo.pid);
  }

  for (const childPids of childrenByPid.values()) {
    childPids.sort((left, right) => left - right);
  }

  return childrenByPid;
}

function getDeepestAllowedChain(rootPid, processTable, childrenByPid, allowedPids) {
  const root = processTable.get(rootPid);
  if (!root || (allowedPids && !allowedPids.has(rootPid))) {
    return [];
  }

  const childPids = (childrenByPid.get(rootPid) || []).filter(
    (childPid) => !allowedPids || allowedPids.has(childPid)
  );

  if (!childPids.length) {
    return [root];
  }

  let bestChildChain = [];
  for (const childPid of childPids) {
    const childChain = getDeepestAllowedChain(
      childPid,
      processTable,
      childrenByPid,
      allowedPids
    );
    if (childChain.length > bestChildChain.length) {
      bestChildChain = childChain;
    }
  }

  return [root, ...bestChildChain];
}

function isShellProcess(processInfo) {
  return ["bash", "zsh", "fish", "sh"].includes(processInfo.name);
}

function summarizeProcess(processInfo) {
  if (!processInfo) {
    return null;
  }

  return {
    pid: processInfo.pid,
    name: processInfo.name,
    argv: clampText(processInfo.argv.join(" "), 240),
  };
}

function buildProcessContextFromMatches(matchingProcesses) {
  if (!matchingProcesses.length) {
    return null;
  }

  const processByPid = new Map(matchingProcesses.map((processInfo) => [processInfo.pid, processInfo]));
  const allowedPids = new Set(processByPid.keys());
  const childrenByPid = buildChildrenMap(processByPid);
  const shellCandidates = matchingProcesses.filter(isShellProcess);

  if (shellCandidates.length !== 1) {
    return {
      processInference:
        shellCandidates.length === 0 ? "uuid-no-shell" : "uuid-ambiguous-shells",
      shellCount: shellCandidates.length,
      shellCandidates: shellCandidates.map(summarizeProcess),
      matchedProcessCount: matchingProcesses.length,
    };
  }

  const shellProcess = shellCandidates[0];
  const chain = getDeepestAllowedChain(
    shellProcess.pid,
    processByPid,
    childrenByPid,
    allowedPids
  );
  const foregroundProcess = chain[chain.length - 1] || shellProcess;

  return {
    processInference: "terminator-uuid",
    processSummary: chain.map((processInfo) => processInfo.name).join(" > "),
    matchedProcessCount: matchingProcesses.length,
    processChain: chain.map(summarizeProcess),
    shellProcess: {
      pid: shellProcess.pid,
      name: shellProcess.name,
      isIdle: shellProcess.pid === foregroundProcess.pid,
    },
    foregroundProcess: summarizeProcess(foregroundProcess),
  };
}

module.exports = {
  buildProcessContextFromMatches,
  clampText,
  readProcessTable,
};
