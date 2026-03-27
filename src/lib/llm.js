function joinUrl(baseUrl, pathname) {
  return `${baseUrl.replace(/\/+$/, "")}${pathname}`;
}

async function requestOpenAiCompatible({ text, mode, config }) {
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
        { role: "user", content: text },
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

async function requestOllama({ text, mode, config }) {
  const response = await fetch(joinUrl(config.baseUrl, "/api/generate"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      prompt: text,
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

async function maybeRewriteText({ text, mode, config }) {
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
      config: {
        ...config.ollama,
        timeoutMs: config.timeoutMs,
      },
    });
  }

  throw new Error(`Unsupported LLM provider: ${provider}`);
}

module.exports = {
  maybeRewriteText,
};
