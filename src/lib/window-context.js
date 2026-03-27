const fsp = require("node:fs/promises");
const { execFile } = require("node:child_process");

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }

      resolve(stdout.trim());
    });
  });
}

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

function parseQuotedStrings(value) {
  return [...value.matchAll(/'([^']*)'/g)].map((match) => match[1]);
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

      const key = entry.slice(0, separator);
      const value = entry.slice(separator + 1);
      result[key] = value;
      return result;
    }, {});
}

function findFocusedNode(node, ancestors = []) {
  if (!node || typeof node !== "object") {
    return null;
  }

  if (node.focused) {
    return { node, ancestors };
  }

  const children = [...(node.nodes || []), ...(node.floating_nodes || [])];
  for (const child of children) {
    const result = findFocusedNode(child, [...ancestors, node]);
    if (result) {
      return result;
    }
  }

  return null;
}

function workspaceFromAncestors(ancestors) {
  return (
    ancestors.find((ancestor) => ancestor?.type === "workspace" && ancestor.name)?.name ||
    ""
  );
}

function normalizeAppKey(baseContext) {
  const candidates = [
    baseContext.appId,
    baseContext.windowInstance,
    baseContext.windowClass,
  ]
    .filter(Boolean)
    .map((value) => value.toLowerCase());

  if (candidates.some((value) => value.includes("terminator"))) {
    return "terminator";
  }

  if (candidates.some((value) => value.includes("code"))) {
    return "vscode";
  }

  if (candidates.some((value) => value.includes("chrome"))) {
    return "chrome";
  }

  return "";
}

function normalizeAppName(baseContext) {
  if (baseContext.appKey === "terminator") {
    return "terminator";
  }

  if (baseContext.appId) {
    return baseContext.appId;
  }

  if (baseContext.windowInstance) {
    return baseContext.windowInstance;
  }

  return baseContext.windowClass || "";
}

async function readProcEntry(pid) {
  try {
    const [status, cmdline, environ] = await Promise.all([
      fsp.readFile(`/proc/${pid}/status`, "utf8"),
      fsp.readFile(`/proc/${pid}/cmdline`),
      fsp.readFile(`/proc/${pid}/environ`),
    ]);

    const name = status.match(/^Name:\s+(.+)$/m)?.[1]?.trim() || "";
    const ppid = Number(status.match(/^PPid:\s+(\d+)$/m)?.[1] || "0");
    const argv = cmdline
      .toString("utf8")
      .split("\u0000")
      .map((value) => value.trim())
      .filter(Boolean);

    return {
      pid: Number(pid),
      ppid,
      name,
      argv,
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

async function getWindowPidFromXdotool(config, windowId) {
  if (!windowId) {
    return 0;
  }

  const windowPidRaw = await runCommand(config.windowContext.xdotoolBin, [
    "getwindowpid",
    String(windowId),
  ]).catch(() => "");

  return Number(windowPidRaw || "0") || 0;
}

async function getFocusedWindowFromI3(config) {
  const raw = await runCommand(config.windowContext.i3MsgBin, ["-t", "get_tree"]);
  const tree = JSON.parse(raw);
  const focused = findFocusedNode(tree);

  if (!focused) {
    return null;
  }

  const { node, ancestors } = focused;
  const windowId = Number(node.window || 0) || 0;
  const windowPid =
    Number(node.pid || node.window_properties?.pid || 0) ||
    (await getWindowPidFromXdotool(config, windowId)) ||
    0;

  const baseContext = {
    source: "i3",
    title: clampText(node.name),
    appId: clampText(node.app_id),
    windowClass: clampText(node.window_properties?.class),
    windowInstance: clampText(node.window_properties?.instance),
    workspace: clampText(workspaceFromAncestors(ancestors), 80),
    windowId: windowId || null,
    windowPid: windowPid || null,
  };

  baseContext.appKey = normalizeAppKey(baseContext);
  baseContext.appName = normalizeAppName(baseContext);
  return baseContext;
}

async function getFocusedWindowFromXdotool(config) {
  const windowIdRaw = await runCommand(config.windowContext.xdotoolBin, [
    "getactivewindow",
  ]).catch(() => "");

  if (!windowIdRaw) {
    return null;
  }

  const [title, windowClass, windowPidRaw] = await Promise.all([
    runCommand(config.windowContext.xdotoolBin, ["getwindowname", windowIdRaw]).catch(
      () => ""
    ),
    runCommand(config.windowContext.xdotoolBin, [
      "getwindowclassname",
      windowIdRaw,
    ]).catch(() => ""),
    runCommand(config.windowContext.xdotoolBin, ["getwindowpid", windowIdRaw]).catch(
      () => ""
    ),
  ]);

  const baseContext = {
    source: "xdotool",
    title: clampText(title),
    appId: "",
    windowClass: clampText(windowClass),
    windowInstance: "",
    workspace: "",
    windowId: Number(windowIdRaw || "0") || null,
    windowPid: Number(windowPidRaw || "0") || null,
  };

  baseContext.appKey = normalizeAppKey(baseContext);
  baseContext.appName = normalizeAppName(baseContext);
  return baseContext;
}

async function getBaseWindowContext(config) {
  try {
    return await getFocusedWindowFromI3(config);
  } catch (_error) {
    // Fall through to xdotool when i3 data is unavailable.
  }

  try {
    return await getFocusedWindowFromXdotool(config);
  } catch (_error) {
    return null;
  }
}

async function listSessionBusNames(config) {
  const output = await runCommand(config.windowContext.gdbusBin, [
    "call",
    "--session",
    "--dest",
    "org.freedesktop.DBus",
    "--object-path",
    "/org/freedesktop/DBus",
    "--method",
    "org.freedesktop.DBus.ListNames",
  ]);

  return parseQuotedStrings(output);
}

async function getFocusedTerminatorUuid(config, busName) {
  const output = await runCommand(config.windowContext.gdbusBin, [
    "call",
    "--session",
    "--dest",
    busName,
    "--object-path",
    "/net/tenshu/Terminator2",
    "--method",
    `${busName}.get_focused_terminal`,
  ]).catch(() => "");

  const [uuid] = parseQuotedStrings(output);
  return uuid || "";
}

function buildProcessContextFromMatches(processTable, matchingProcesses) {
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

async function enrichTerminatorWindowContext(baseContext, config) {
  const busNames = (await listSessionBusNames(config)).filter((name) =>
    name.startsWith("net.tenshu.Terminator2")
  );

  for (const busName of busNames) {
    const focusedTerminalUuid = await getFocusedTerminatorUuid(config, busName);
    if (!focusedTerminalUuid) {
      continue;
    }

    const processTable = await readProcessTable();
    const matchingProcesses = [...processTable.values()].filter((processInfo) => {
      return (
        processInfo.environ.TERMINATOR_UUID === focusedTerminalUuid &&
        (!processInfo.environ.TERMINATOR_DBUS_NAME ||
          processInfo.environ.TERMINATOR_DBUS_NAME === busName)
      );
    });

    const processContext = buildProcessContextFromMatches(processTable, matchingProcesses);

    return {
      appIntegration: "terminator",
      terminalUuid: focusedTerminalUuid,
      terminatorBusName: busName,
      ...processContext,
    };
  }

  return {
    appIntegration: "terminator",
    processInference: "terminator-unavailable",
  };
}

const APP_ENRICHERS = {
  terminator: enrichTerminatorWindowContext,
};

async function enrichWindowContext(baseContext, config) {
  const enricher = APP_ENRICHERS[baseContext.appKey];
  if (!enricher) {
    return baseContext;
  }

  try {
    const enrichment = await enricher(baseContext, config);
    return {
      ...baseContext,
      ...(enrichment || {}),
    };
  } catch (error) {
    return {
      ...baseContext,
      appIntegration: baseContext.appKey,
      processInference: `${baseContext.appKey}-error`,
      integrationError: error.message,
    };
  }
}

async function getFocusedWindowContext(config) {
  if (!config.windowContext.enabled) {
    return null;
  }

  const baseContext = await getBaseWindowContext(config);
  if (!baseContext) {
    return null;
  }

  return enrichWindowContext(baseContext, config);
}

module.exports = {
  getFocusedWindowContext,
};
