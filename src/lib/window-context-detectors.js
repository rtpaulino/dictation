const { execCommand } = require("./subprocess");
const { clampText } = require("./process-inspection");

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

async function getWindowPidFromXdotool(config, windowId) {
  if (!windowId) {
    return 0;
  }

  const windowPidRaw = await execCommand(config.windowContext.xdotoolBin, [
    "getwindowpid",
    String(windowId),
  ]).catch(() => "");

  return Number(windowPidRaw || "0") || 0;
}

function finalizeBaseContext(baseContext) {
  baseContext.appKey = normalizeAppKey(baseContext);
  baseContext.appName = normalizeAppName(baseContext);
  return baseContext;
}

async function getFocusedWindowFromI3(config) {
  const raw = await execCommand(config.windowContext.i3MsgBin, ["-t", "get_tree"]);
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

  return finalizeBaseContext({
    source: "i3",
    title: clampText(node.name),
    appId: clampText(node.app_id),
    windowClass: clampText(node.window_properties?.class),
    windowInstance: clampText(node.window_properties?.instance),
    workspace: clampText(workspaceFromAncestors(ancestors), 80),
    windowId: windowId || null,
    windowPid: windowPid || null,
  });
}

async function getFocusedWindowFromXdotool(config) {
  const windowIdRaw = await execCommand(config.windowContext.xdotoolBin, [
    "getactivewindow",
  ]).catch(() => "");

  if (!windowIdRaw) {
    return null;
  }

  const [title, windowClass, windowPidRaw] = await Promise.all([
    execCommand(config.windowContext.xdotoolBin, ["getwindowname", windowIdRaw]).catch(
      () => ""
    ),
    execCommand(config.windowContext.xdotoolBin, [
      "getwindowclassname",
      windowIdRaw,
    ]).catch(() => ""),
    execCommand(config.windowContext.xdotoolBin, ["getwindowpid", windowIdRaw]).catch(
      () => ""
    ),
  ]);

  return finalizeBaseContext({
    source: "xdotool",
    title: clampText(title),
    appId: "",
    windowClass: clampText(windowClass),
    windowInstance: "",
    workspace: "",
    windowId: Number(windowIdRaw || "0") || null,
    windowPid: Number(windowPidRaw || "0") || null,
  });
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

module.exports = {
  getBaseWindowContext,
};
