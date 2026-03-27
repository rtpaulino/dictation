const fsp = require("node:fs/promises");
const path = require("node:path");

async function ensureParent(pathname) {
  await fsp.mkdir(path.dirname(pathname), { recursive: true });
}

async function trimExpiredLog(config) {
  const retentionMs = config.logging.retentionMs;
  if (!retentionMs || retentionMs <= 0) {
    return;
  }

  try {
    const stats = await fsp.stat(config.paths.log);
    const ageMs = Date.now() - stats.mtimeMs;
    if (ageMs < retentionMs) {
      return;
    }

    await fsp.writeFile(config.paths.log, "", "utf8");
  } catch (_error) {
    // Ignore missing log files and retention check failures.
  }
}

function formatSection(title, value) {
  const body =
    value == null
      ? ""
      : typeof value === "string"
        ? value
        : JSON.stringify(value, null, 2);

  return [`[${title}]`, body || "(empty)", ""].join("\n");
}

async function appendLog(config, event, sections = {}) {
  const pathname = config.paths.log;
  const lines = [
    `=== ${new Date().toISOString()} ${event} ===`,
    "",
  ];

  for (const [title, value] of Object.entries(sections)) {
    lines.push(formatSection(title, value));
  }

  lines.push("");

  await ensureParent(pathname);
  await trimExpiredLog(config);
  await fsp.appendFile(pathname, `${lines.join("\n")}\n`, "utf8");
}

async function appendDebugLog(config, event, sections = {}) {
  try {
    await appendLog(config, event, sections);
  } catch (_error) {
    // Logging is best-effort and should never break dictation.
  }
}

module.exports = {
  appendDebugLog,
};
