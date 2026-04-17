#!/usr/bin/env node

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { spawn } = require("node:child_process");
const path = require("node:path");

const { getConfig } = require("./lib/config");
const { getMode } = require("./lib/modes");
const { runDaemon, listModes } = require("./lib/daemon");

const config = getConfig();

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function isProcessAlive(pid) {
  if (!pid) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (_error) {
    return false;
  }
}

async function readPid() {
  try {
    const raw = await fsp.readFile(config.paths.pid, "utf8");
    const pid = Number(raw.trim());
    return Number.isInteger(pid) ? pid : null;
  } catch (_error) {
    return null;
  }
}

async function readState() {
  try {
    const raw = await fsp.readFile(config.paths.state, "utf8");
    return JSON.parse(raw);
  } catch (_error) {
    return {
      mode: config.llm.mode,
      status: "idle",
      lastText: "",
      lastRawText: "",
      lastWindowContext: null,
      lastError: "",
      startedAt: null,
    };
  }
}

async function ensureDaemon() {
  const pid = await readPid();
  if (isProcessAlive(pid)) {
    return pid;
  }

  const child = spawn(process.execPath, [path.join(__dirname, "cli.js"), "daemon"], {
    detached: true,
    stdio: "ignore",
  });

  child.unref();

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));

    const nextPid = await readPid();
    if (isProcessAlive(nextPid)) {
      return nextPid;
    }
  }

  throw new Error("Daemon did not start in time");
}

async function signalDaemon(signal) {
  const pid = await ensureDaemon();
  process.kill(pid, signal);
  await new Promise((resolve) => setTimeout(resolve, 50));
  return status();
}

async function quitDaemon() {
  const pid = await readPid();
  if (!isProcessAlive(pid)) {
    return status();
  }

  process.kill(pid, "SIGTERM");

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (!isProcessAlive(pid)) {
      break;
    }
  }

  return status();
}

async function restartDaemon() {
  await quitDaemon();
  await ensureDaemon();
  return status();
}

async function status() {
  const pid = await readPid();
  const state = await readState();
  return {
    pid,
    alive: isProcessAlive(pid),
    state,
  };
}

async function setMode(modeName) {
  if (!getMode(modeName)) {
    throw new Error(`Unknown mode: ${modeName}`);
  }

  await fsp.mkdir(path.dirname(config.paths.userConfig), { recursive: true });
  await fsp.writeFile(config.paths.userConfig, JSON.stringify({ mode: modeName }, null, 2));

  const state = await readState();
  const next = {
    ...state,
    mode: modeName,
  };
  await fsp.mkdir(path.dirname(config.paths.state), { recursive: true });
  await fsp.writeFile(config.paths.state, JSON.stringify(next, null, 2));
  return status();
}

async function main() {
  const command = process.argv[2] || "status";

  if (command === "daemon") {
    await runDaemon();
    return;
  }

  if (command === "start") {
    const modeOverride = process.argv[3];
    if (modeOverride) {
      if (!getMode(modeOverride)) {
        throw new Error(`Unknown mode: ${modeOverride}`);
      }
      await fsp.mkdir(path.dirname(config.paths.recordingMode), { recursive: true });
      await fsp.writeFile(config.paths.recordingMode, modeOverride, "utf8");
    }
    printJson(await signalDaemon("SIGUSR1"));
    return;
  }

  if (command === "stop") {
    printJson(await signalDaemon("SIGUSR2"));
    return;
  }

  if (command === "status") {
    printJson(await status());
    return;
  }

  if (command === "quit") {
    printJson(await quitDaemon());
    return;
  }

  if (command === "restart") {
    printJson(await restartDaemon());
    return;
  }

  if (command === "mode") {
    const modeName = process.argv[3];
    if (!modeName) {
      printJson({
        current: (await status()).state.mode,
        modes: listModes(),
      });
      return;
    }

    printJson(await setMode(modeName));
    return;
  }

  if (command === "modes") {
    printJson({
      modes: listModes(),
    });
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
