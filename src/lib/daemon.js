const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { spawn } = require("node:child_process");
const path = require("node:path");

const { getConfig, getUserMode } = require("./config");
const { buildRewritePrompt, maybeRewriteText } = require("./llm");
const { appendDebugLog } = require("./logger");
const { getMode, listModes } = require("./modes");
const { notify, playSound, transcribeAudio, typeText } = require("./processors");
const { maybeExecuteCommandMode, maybeExecuteVoiceCommand } = require("./voice-commands");
const { getFocusedWindowContext } = require("./window-context");

async function ensureParent(pathname) {
  await fsp.mkdir(path.dirname(pathname), { recursive: true });
}

class DictationDaemon {
  constructor(config = getConfig()) {
    this.config = config;
    this.recording = null;
    this.queue = Promise.resolve();
    this.keepAliveTimer = null;
    this.state = {
      mode: config.llm.mode,
      status: "idle",
      lastText: "",
      lastRawText: "",
      lastWindowContext: null,
      lastError: "",
      startedAt: null,
    };
  }

  async loadState() {
    try {
      const raw = await fsp.readFile(this.config.paths.state, "utf8");
      const json = JSON.parse(raw);
      this.state.lastText = json.lastText || "";
      this.state.lastRawText = json.lastRawText || "";
      this.state.lastWindowContext = json.lastWindowContext || null;
      this.state.lastError = json.lastError || "";
    } catch (_error) {
      // No saved state yet.
    }
  }

  async saveState() {
    await ensureParent(this.config.paths.state);
    await fsp.writeFile(this.config.paths.state, JSON.stringify(this.state, null, 2));
  }

  async start() {
    await this.loadState();
    await fsp.writeFile(this.config.paths.pid, String(process.pid));
    await this.saveState();
    await appendDebugLog(this.config, "daemon-start", {
      pid: process.pid,
      mode: this.state.mode,
      logPath: this.config.paths.log,
    });

    process.on("SIGUSR1", () => {
      this.enqueue(() => this.startRecording()).catch(() => {});
    });

    process.on("SIGUSR2", () => {
      this.enqueue(() => this.stopRecording()).catch(() => {});
    });

    process.on("SIGTERM", () => {
      this.enqueue(() => this.shutdown()).finally(() => process.exit(0));
    });

    process.on("SIGINT", () => {
      this.enqueue(() => this.shutdown()).finally(() => process.exit(0));
    });

    this.keepAliveTimer = setInterval(() => {}, 60_000);
  }

  enqueue(task) {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
  }

  status() {
    return {
      state: this.state,
      recording: Boolean(this.recording),
    };
  }

  async setMode(modeName) {
    const mode = getMode(modeName);
    if (!mode) {
      throw new Error(`Unknown mode: ${modeName}`);
    }

    this.state.mode = modeName;
    await this.saveState();
    await notify(`Mode: ${modeName}`, this.config);
    return this.status();
  }

  async startRecording() {
    if (this.recording?.child && !this.recording.child.killed) {
      return this.status();
    }

    const recordingMode = await this.readRecordingModeOverride();

    // Reload persistent mode from user config so `mode` changes take effect
    // without requiring a daemon restart.
    this.state.mode = getUserMode();

    await fsp.rm(this.config.paths.audio, { force: true });

    const child = spawn(
      this.config.recording.ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        this.config.recording.inputFormat,
        "-i",
        this.config.recording.inputDevice,
        "-ac",
        String(this.config.recording.channels),
        "-ar",
        String(this.config.recording.sampleRate),
        this.config.paths.audio,
      ],
      {
        stdio: "ignore",
      }
    );

    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 100);

      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });

      child.once("exit", (code) => {
        if (code !== null) {
          clearTimeout(timer);
          reject(new Error(`ffmpeg exited early with code ${code}`));
        }
      });
    });

    this.recording = {
      child,
      startedAt: Date.now(),
      mode: recordingMode,
    };

    this.state.status = "recording";
    this.state.startedAt = new Date(this.recording.startedAt).toISOString();
    this.state.lastError = "";
    await this.saveState();
    await appendDebugLog(this.config, "recording-start", {
      mode: recordingMode || this.state.mode,
      recordingModeOverride: recordingMode || null,
      audioPath: this.config.paths.audio,
      startedAt: this.state.startedAt,
    });
    await playSound(this.config.sounds.startSound, this.config);
    return this.status();
  }

  async stopRecording() {
    if (!this.recording) {
      return this.status();
    }

    const { child, startedAt, mode: recordingMode } = this.recording;
    this.recording = null;
    this.state.status = "processing";
    this.state.startedAt = null;
    await this.saveState();

    try {
      await this.stopFfmpeg(child);
      const durationMs = Date.now() - startedAt;

      if (durationMs < this.config.recording.minDurationMs) {
        await fsp.rm(this.config.paths.audio, { force: true });
        this.state.status = "idle";
        await this.saveState();
        await appendDebugLog(this.config, "recording-discarded", {
          durationMs,
          reason: "below minimum duration",
        });
        return this.status();
      }

      const stats = await fsp.stat(this.config.paths.audio);
      if (!stats.size) {
        throw new Error("No audio recorded");
      }

      const rawText = await transcribeAudio({
        audioPath: this.config.paths.audio,
        config: this.config,
      });

      if (!rawText) {
        throw new Error("Empty transcription");
      }

      const mode = getMode(recordingMode || this.state.mode);

      if (mode.commandMode) {
        const commandResult = await this.handleCommandMode(rawText);
        return this.finishSuccessfulResult({
          rawText,
          textToType: commandResult.handled
            ? `[command] ${commandResult.id}`
            : `[unrecognized command] ${commandResult.phrase}`,
          windowContext: null,
        });
      }

      const commandResult = await this.handleVoiceCommand(rawText);
      if (commandResult?.handled) {
        return this.finishSuccessfulResult({
          rawText,
          textToType: `[command] ${commandResult.id}`,
          windowContext: null,
        });
      }

      const windowContext = await getFocusedWindowContext(this.config);
      const textToType = await this.rewriteTranscript({
        text: rawText,
        mode,
        windowContext,
      });
      await typeText(textToType, this.config);
      return this.finishSuccessfulResult({
        rawText,
        textToType,
        windowContext,
      });
    } catch (error) {
      this.state.status = "idle";
      this.state.lastError = error.message;
      await this.saveState();
      await appendDebugLog(this.config, "dictation-error", {
        mode: this.state.mode,
        error: error.message,
        stack: error.stack || "",
      });
      throw error;
    } finally {
      await fsp.rm(this.config.paths.audio, { force: true });
      await playSound(this.config.sounds.stopSound, this.config);
    }
  }

  async readRecordingModeOverride() {
    try {
      const raw = await fsp.readFile(this.config.paths.recordingMode, "utf8");
      await fsp.rm(this.config.paths.recordingMode, { force: true });
      const modeName = raw.trim();
      return getMode(modeName) ? modeName : null;
    } catch (_error) {
      return null;
    }
  }

  async handleCommandMode(rawText) {
    const command = await maybeExecuteCommandMode({
      text: rawText,
      config: this.config,
    });

    await appendDebugLog(this.config, "voice-command", {
      rawText,
      command,
      mode: "command",
    });

    return command;
  }

  async handleVoiceCommand(rawText) {
    const command = await maybeExecuteVoiceCommand({
      text: rawText,
      config: this.config,
    });

    if (!command) {
      return null;
    }

    await appendDebugLog(this.config, "voice-command", {
      rawText,
      command,
    });

    return command;
  }

  async rewriteTranscript({ text, mode, windowContext }) {
    const rewritePrompt = buildRewritePrompt({
      text,
      windowContext,
    });

    await appendDebugLog(this.config, "llm-request", {
      provider: this.config.llm.provider,
      mode: this.state.mode,
      rawText: text,
      windowContext,
      systemPrompt: mode.useLlm ? mode.systemPrompt : "",
      userPrompt: mode.useLlm ? rewritePrompt : text,
    });

    const finalText = await maybeRewriteText({
      text,
      mode,
      config: this.config.llm,
      windowContext,
    });

    const textToType = finalText || text;
    await appendDebugLog(this.config, "dictation-result", {
      mode: this.state.mode,
      finalText,
      textToType,
    });

    return textToType;
  }

  async finishSuccessfulResult({ rawText, textToType, windowContext }) {
    this.state.status = "idle";
    this.state.lastRawText = rawText;
    this.state.lastText = textToType;
    this.state.lastWindowContext = windowContext;
    this.state.lastError = "";
    await this.saveState();
    return this.status();
  }

  async shutdown() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }

    if (this.recording?.child) {
      await this.stopFfmpeg(this.recording.child);
      this.recording = null;
    }

    await fsp.rm(this.config.paths.pid, { force: true });
    await appendDebugLog(this.config, "daemon-stop", {
      pid: process.pid,
    });
  }

  async stopFfmpeg(child) {
    if (child.exitCode != null) {
      return;
    }

    child.kill("SIGINT");
    const finished = await this.waitForExit(child, 500);
    if (finished) {
      return;
    }

    child.kill("SIGTERM");
    await this.waitForExit(child, 500);
  }

  waitForExit(child, timeoutMs) {
    return new Promise((resolve) => {
      if (child.exitCode != null) {
        resolve(true);
        return;
      }

      const timer = setTimeout(() => {
        cleanup();
        resolve(false);
      }, timeoutMs);

      const onExit = () => {
        cleanup();
        resolve(true);
      };

      const cleanup = () => {
        clearTimeout(timer);
        child.off("exit", onExit);
      };

      child.once("exit", onExit);
    });
  }
}

async function runDaemon() {
  const daemon = new DictationDaemon();
  await daemon.start();
}

module.exports = {
  DictationDaemon,
  runDaemon,
  listModes,
};
