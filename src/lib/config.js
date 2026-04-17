const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP_DIR = process.env.DICTATION_TMP_DIR || os.tmpdir();
const USER_CONFIG_PATH =
  process.env.DICTATION_CONFIG_PATH ||
  path.join(os.homedir(), ".config", "dictation.json");

const paths = {
  pid: path.join(TMP_DIR, "dictation-ptt-daemon.pid"),
  audio: path.join(TMP_DIR, "dictation-ptt.wav"),
  state: path.join(TMP_DIR, "dictation-ptt-state.json"),
  recordingMode: path.join(TMP_DIR, "dictation-ptt-recording-mode"),
  log: path.join(TMP_DIR, "dictation-ptt.log"),
  userConfig: USER_CONFIG_PATH,
};

function loadUserConfig() {
  try {
    const raw = fs.readFileSync(USER_CONFIG_PATH, "utf8");
    const json = JSON.parse(raw);
    return json && typeof json === "object" ? json : {};
  } catch (_error) {
    return {};
  }
}

function numberEnv(name, fallback) {
  const value = process.env[name];
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolEnv(name, fallback) {
  const value = process.env[name];
  if (value == null) {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function getConfig() {
  const userConfig = loadUserConfig();

  return {
    paths,
    whisper: {
      url:
        process.env.DICTATION_WHISPER_URL || "http://127.0.0.1:9001/inference",
      timeoutMs: numberEnv("DICTATION_WHISPER_TIMEOUT_MS", 60_000),
    },
    recording: {
      ffmpegBin: process.env.DICTATION_FFMPEG_BIN || "ffmpeg",
      inputFormat: process.env.DICTATION_AUDIO_INPUT_FORMAT || "pulse",
      inputDevice: process.env.DICTATION_AUDIO_INPUT_DEVICE || "default",
      sampleRate: numberEnv("DICTATION_SAMPLE_RATE", 16_000),
      channels: numberEnv("DICTATION_CHANNELS", 1),
      minDurationMs: numberEnv("DICTATION_MIN_DURATION_MS", 200),
    },
    typing: {
      xdotoolBin: process.env.DICTATION_XDOTOOL_BIN || "xdotool",
      delayMs: numberEnv("DICTATION_TYPE_DELAY_MS", 1),
      enabled: boolEnv("DICTATION_TYPE_ENABLED", true),
    },
    commands: {
      playerctlBin: process.env.DICTATION_PLAYERCTL_BIN || "playerctl",
    },
    windowContext: {
      enabled: boolEnv("DICTATION_WINDOW_CONTEXT_ENABLED", true),
      i3MsgBin: process.env.DICTATION_I3MSG_BIN || "i3-msg",
      gdbusBin: process.env.DICTATION_GDBUS_BIN || "gdbus",
      xdotoolBin: process.env.DICTATION_XDOTOOL_BIN || "xdotool",
    },
    notify: {
      enabled: boolEnv("DICTATION_NOTIFY_ENABLED", true),
      command: process.env.DICTATION_NOTIFY_BIN || "notify-send",
      title: process.env.DICTATION_NOTIFY_TITLE || "Dictation",
    },
    sounds: {
      enabled: boolEnv("DICTATION_SOUNDS_ENABLED", true),
      playerBin: process.env.DICTATION_SOUND_PLAYER_BIN || "ffplay",
      startSound:
        process.env.DICTATION_START_SOUND ||
        "/usr/share/sounds/freedesktop/stereo/message.oga",
      stopSound:
        process.env.DICTATION_STOP_SOUND ||
        "/usr/share/sounds/freedesktop/stereo/message.oga",
      ffplayArgs: (
        process.env.DICTATION_SOUND_PLAYER_ARGS ||
        "-autoexit -nodisp -loglevel quiet"
      )
        .split(/\s+/)
        .filter(Boolean),
    },
    logging: {
      retentionMs: numberEnv("DICTATION_LOG_RETENTION_MS", 6 * 60 * 60 * 1000),
    },
    llm: {
      provider: process.env.DICTATION_LLM_PROVIDER || "ollama",
      mode: process.env.DICTATION_MODE || userConfig.mode || "raw",
      timeoutMs: numberEnv("DICTATION_LLM_TIMEOUT_MS", 45_000),
      openai: {
        baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
        apiKey: process.env.OPENAI_API_KEY || "",
        model: process.env.DICTATION_OPENAI_MODEL || "gpt-4.1-mini",
      },
      ollama: {
        baseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
        model: process.env.DICTATION_OLLAMA_MODEL || "gemma3:4b-it-qat",
      },
    },
  };
}

function getUserMode() {
  const userConfig = loadUserConfig();
  return process.env.DICTATION_MODE || userConfig.mode || "raw";
}

module.exports = {
  getConfig,
  getUserMode,
};
