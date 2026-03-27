function joinUrl(baseUrl, pathname) {
  return `${baseUrl.replace(/\/+$/, "")}${pathname}`;
}

function buildWindowContextBlock(windowContext) {
  if (!windowContext) {
    return "";
  }

  const appIdentifier = windowContext.appName || windowContext.appId || windowContext.windowClass || "";
  const lines = [
    windowContext.title ? `- window_title: ${windowContext.title}` : "",
    appIdentifier ? `- app: ${appIdentifier}` : "",
    windowContext.shellProcess?.name
      ? `- shell_process: ${windowContext.shellProcess.name}${windowContext.shellProcess.isIdle ? " (idle)" : ""}`
      : "",
    windowContext.foregroundProcess?.name
      ? `- foreground_process: ${windowContext.foregroundProcess.name}`
      : "",
  ].filter(Boolean);

  if (!lines.length) {
    return "";
  }

  return [
    "Active window context:",
    ...lines,
    "Use this only as weak disambiguation context for likely recognition errors.",
    "Do not mention the window or invent details the speaker did not say.",
  ].join("\n");
}

function buildRewritePrompt({ text, windowContext }) {
  const contextBlock = buildWindowContextBlock(windowContext);

  if (!contextBlock) {
    return text;
  }

  return [contextBlock, "", "Transcript:", text].join("\n");
}

async function requestOpenAiCompatible({ text, mode, config, windowContext }) {
  const response = await fetch(joinUrl(config.baseUrl, "/chat/completions"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.1,
      messages: [
        { role: "system", content: mode.systemPrompt },
        { role: "user", content: buildRewritePrompt({ text, windowContext }) },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`OpenAI request failed with ${response.status}`);
  }

  const json = await response.json();
  return json.choices?.[0]?.message?.content?.trim() || "";
}

async function requestOllama({ text, mode, config, windowContext }) {
  const response = await fetch(joinUrl(config.baseUrl, "/api/generate"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      prompt: buildRewritePrompt({ text, windowContext }),
      system: mode.systemPrompt,
      options: {
        temperature: 0.1,
      },
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Ollama request failed with ${response.status}`);
  }

  const json = await response.json();
  return json.response?.trim() || "";
}

async function maybeRewriteText({ text, mode, config, windowContext }) {
  if (!mode.useLlm) {
    return text;
  }

  const provider = config.provider;

  if (provider === "none") {
    return text;
  }

  if (provider === "openai") {
    if (!config.openai.apiKey) {
      throw new Error("OPENAI_API_KEY is not set");
    }

    return requestOpenAiCompatible({
      text,
      mode,
      windowContext,
      config: {
        ...config.openai,
        timeoutMs: config.timeoutMs,
      },
    });
  }

  if (provider === "ollama") {
    return requestOllama({
      text,
      mode,
      windowContext,
      config: {
        ...config.ollama,
        timeoutMs: config.timeoutMs,
      },
    });
  }

  throw new Error(`Unsupported LLM provider: ${provider}`);
}

module.exports = {
  buildRewritePrompt,
  maybeRewriteText,
};
