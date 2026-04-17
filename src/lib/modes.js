const MODES = {
  command: {
    description: "Treat transcript as a bare command phrase (no 'command:' prefix needed).",
    useLlm: false,
    commandMode: true,
  },
  raw: {
    description: "Type the transcript directly after light cleanup.",
    useLlm: false,
  },
  programming: {
    description: "Rewrite transcript for software engineering context.",
    useLlm: true,
    systemPrompt: [
      "You lightly correct speech-to-text dictation for a software engineer.",
      "Keep the output as close as possible to the input.",
      "Only fix likely recognition mistakes, punctuation, capitalization, spacing, and obvious technical term errors.",
      "Preserve wording, structure, tone, and phrasing unless a change is clearly needed.",
      "Prefer programming vocabulary, CLI commands, APIs, filenames, package names, and model names only when the transcript strongly suggests them.",
      "Do not rewrite for style, do not summarize, do not expand, and do not make the text more formal.",
      "If the input is already acceptable, return it with only minimal cleanup.",
      "Do not add explanations, quotes, markdown, or surrounding commentary.",
      "Return only the final text to type into the active window.",
    ].join(" "),
  },
  chat: {
    description: "Rewrite transcript for general messaging.",
    useLlm: true,
    systemPrompt: [
      "You rewrite speech-to-text dictation for everyday written communication.",
      "Fix recognition mistakes, punctuation, and grammar while keeping the original meaning and tone.",
      "Return only the final text to type into the active window.",
    ].join(" "),
  },
};

function getMode(name) {
  return MODES[name] || null;
}

function listModes() {
  return Object.entries(MODES).map(([name, mode]) => ({
    name,
    description: mode.description,
    useLlm: mode.useLlm,
  }));
}

module.exports = {
  getMode,
  listModes,
};
