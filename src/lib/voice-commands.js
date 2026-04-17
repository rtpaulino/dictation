const processors = require("./processors");

const COMMAND_DEFINITIONS = [
  {
    id: "media-start",
    description: "Start media playback",
    phrases: ["play"],
    execute: async (config, runCommand) => {
      await runCommand(config.commands.playerctlBin, ["play"]);
    },
  },
  {
    id: "media-stop",
    description: "Stop media playback",
    phrases: ["pause", "stop"],
    execute: async (config, runCommand) => {
      await runCommand(config.commands.playerctlBin, ["pause"]);
    },
  },
  {
    id: "media-next",
    description: "Skip to the next track",
    phrases: ["next"],
    execute: async (config, runCommand) => {
      await runCommand(config.commands.playerctlBin, ["next"]);
    },
  },
];

function normalizeCommandText(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseVoiceCommand(text) {
  const normalized = normalizeCommandText(text);
  const match = normalized.match(/^command\b\s*(.*)$/);
  if (!match) {
    return null;
  }

  const phrase = (match[1] || "").trim();
  if (!phrase) {
    return null;
  }

  const definition = COMMAND_DEFINITIONS.find((candidate) =>
    candidate.phrases.includes(phrase),
  );

  return {
    id: definition?.id || "",
    phrase,
    description: definition?.description || "",
    recognized: Boolean(definition),
  };
}

async function executeVoiceCommand(
  command,
  config,
  runCommand = processors.runCommand,
) {
  const definition = COMMAND_DEFINITIONS.find(
    (candidate) => candidate.id === command.id,
  );
  if (!definition) {
    return;
  }

  await definition.execute(config, runCommand);
}

async function maybeExecuteVoiceCommand({
  text,
  config,
  runCommand = processors.runCommand,
}) {
  const command = parseVoiceCommand(text);
  if (!command) {
    return null;
  }

  if (!command.recognized) {
    return {
      ...command,
      handled: false,
    };
  }

  await executeVoiceCommand(command, config, runCommand);

  return {
    ...command,
    handled: true,
    textToType: "",
  };
}

function parseCommandPhraseDirect(text) {
  const phrase = normalizeCommandText(text);
  if (!phrase) {
    return null;
  }

  const definition = COMMAND_DEFINITIONS.find((candidate) =>
    candidate.phrases.includes(phrase),
  );

  return {
    id: definition?.id || "",
    phrase,
    description: definition?.description || "",
    recognized: Boolean(definition),
  };
}

async function maybeExecuteCommandMode({
  text,
  config,
  runCommand = processors.runCommand,
}) {
  const command = parseCommandPhraseDirect(text);
  if (!command) {
    return null;
  }

  if (!command.recognized) {
    return {
      ...command,
      handled: false,
    };
  }

  await executeVoiceCommand(command, config, runCommand);

  return {
    ...command,
    handled: true,
    textToType: "",
  };
}

module.exports = {
  maybeExecuteCommandMode,
  maybeExecuteVoiceCommand,
  parseCommandPhraseDirect,
  parseVoiceCommand,
};
