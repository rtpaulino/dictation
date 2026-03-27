const fs = require("node:fs/promises");
const { spawn } = require("node:child_process");

function normalizeTranscript(text) {
  return text
    .replace(/\s+/g, " ")
    .replace(/^\s*-\s*/, "")
    .trim();
}

async function transcribeAudio({ audioPath, config }) {
  const buffer = await fs.readFile(audioPath);
  const form = new FormData();
  form.append("file", new Blob([buffer]), "dictation.wav");

  const response = await fetch(config.whisper.url, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(config.whisper.timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Whisper request failed with ${response.status}`);
  }

  const json = await response.json();
  return normalizeTranscript(json.text || "");
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: options.stdio || "ignore",
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

async function typeText(text, config) {
  if (!config.typing.enabled) {
    return;
  }

  await runCommand(config.typing.xdotoolBin, [
    "type",
    "--delay",
    String(config.typing.delayMs),
    "--clearmodifiers",
    text,
  ]);
}

async function notify(message, config) {
  if (!config.notify.enabled) {
    return;
  }

  try {
    await runCommand(config.notify.command, [config.notify.title, message]);
  } catch (_error) {
    // Notifications are best-effort and should not fail the pipeline.
  }
}

async function playSound(soundPath, config) {
  if (!config.sounds.enabled) {
    return;
  }

  try {
    const args =
      config.sounds.playerBin === "ffplay"
        ? [...config.sounds.ffplayArgs, soundPath]
        : [soundPath];

    await runCommand(config.sounds.playerBin, args);
  } catch (_error) {
    // Sound cues are best-effort and should not fail the pipeline.
  }
}

module.exports = {
  normalizeTranscript,
  notify,
  playSound,
  transcribeAudio,
  typeText,
};
