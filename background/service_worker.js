importScripts("../shared/defaults.js", "../shared/prompts.js");

const STORAGE_SETTINGS_KEY = "inlineInsightSettings";
const STORAGE_CACHE_KEY = "inlineInsightCache";

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "inline-insight") return;

  let abortController = null;

  port.onDisconnect.addListener(() => {
    if (abortController) abortController.abort();
  });

  port.onMessage.addListener((message) => {
    if (!message || !message.type) return;

    if (message.type === "abort") {
      if (abortController) abortController.abort();
      return;
    }

    abortController = new AbortController();
    if (message.type === "initial") {
      handleInitialRequest(port, message.payload, abortController.signal);
    } else if (message.type === "follow-up") {
      handleFollowUpRequest(port, message.payload, abortController.signal);
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "test-connection") {
    testConnection()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => {
        console.error("[Inline Insight] connection test failed", error);
        sendResponse({ ok: false, error: readableError(error) });
      });
    return true;
  }

  if (message.type === "fetch-models") {
    fetchModels()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => {
        console.error("[Inline Insight] model fetch failed", error);
        sendResponse({ ok: false, error: readableError(error) });
      });
    return true;
  }

  return false;
});

async function handleInitialRequest(port, payload, signal) {
  let settings = null;
  try {
    settings = await getSettings();
    if (!settings.enabled) {
      throw new Error("Inline Insight is disabled in options.");
    }
    if (!settings.chatUrl || !settings.model) {
      throw new Error("Please configure Chat URL and model in extension options.");
    }

    const messages = InlineInsightPrompts.buildInitialMessages(
      payload.selectedText,
      payload.context,
      settings
    );
    await streamWithCache(port, settings, messages, signal);
  } catch (error) {
    post(port, { type: "error", error: buildErrorPayload(error, settings) });
  }
}

async function handleFollowUpRequest(port, payload, signal) {
  let settings = null;
  try {
    settings = await getSettings();
    const messages = InlineInsightPrompts.buildFollowUpMessages(
      payload.question,
      payload.selectedText,
      payload.context,
      payload.previousAnswer || "",
      settings
    );
    await streamChatCompletions(port, settings, messages, signal);
    post(port, { type: "done" });
  } catch (error) {
    post(port, { type: "error", error: buildErrorPayload(error, settings) });
  }
}

async function streamWithCache(port, settings, messages, signal) {
  const cacheKey = await buildCacheKey(settings, messages);

  if (settings.cacheEnabled) {
    const cached = await readCache(cacheKey);
    if (cached) {
      post(port, { type: "content", text: cached, cached: true });
      post(port, { type: "done", cached: true });
      return;
    }
  }

  let responseText = "";
  await streamChatCompletions(
    port,
    settings,
    messages,
    signal,
    (chunk) => {
      if (chunk.type === "content") responseText += chunk.text;
    }
  );

  if (settings.cacheEnabled && responseText.trim()) {
    await writeCache(cacheKey, responseText, settings.maxCacheEntries);
  }
  post(port, { type: "done" });
}

async function streamChatCompletions(port, settings, messages, signal, onChunk) {
  const response = await fetch(settings.chatUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {})
    },
    body: JSON.stringify({
      model: settings.model,
      messages,
      stream: true,
      temperature: Number(settings.temperature ?? 0.3)
    }),
    signal
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const error = new Error(`LLM API error ${response.status}: ${body}`);
    error.status = response.status;
    error.endpoint = settings.chatUrl;
    throw error;
  }

  if (!response.body) {
    throw new Error("LLM API response body is empty.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const delta = extractSseDelta(line);
        if (delta.reasoning) {
          const chunk = { type: "reasoning", text: delta.reasoning };
          if (onChunk) onChunk(chunk);
          post(port, chunk);
        }
        if (delta.content) {
          const chunk = { type: "content", text: delta.content };
          if (onChunk) onChunk(chunk);
          post(port, chunk);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function extractSseDelta(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return {};

  const data = trimmed.slice(5).trim();
  if (!data || data === "[DONE]") return {};

  try {
    const json = JSON.parse(data);
    const delta = json.choices?.[0]?.delta || {};
    return {
      content: delta.content || "",
      reasoning: delta.reasoning_content || delta.reasoning || ""
    };
  } catch {
    return {};
  }
}

async function testConnection() {
  const settings = await getSettings();
  const response = await fetch(settings.chatUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {})
    },
    body: JSON.stringify({
      model: settings.model,
      messages: [
        { role: "system", content: "Reply with JSON only." },
        { role: "user", content: 'Return {"ok":true}.' }
      ],
      stream: false,
      temperature: 0
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`LLM API error ${response.status}: ${body}`);
  }

  return { status: response.status };
}

async function fetchModels() {
  const settings = await getSettings();
  const modelUrl = getModelUrl(settings);
  if (!modelUrl) {
    throw new Error("Please configure Model URL or use a standard Chat URL.");
  }

  console.info("[Inline Insight] fetching models", { modelUrl });
  const response = await fetch(modelUrl, {
    method: "GET",
    headers: {
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {})
    }
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Model API error ${response.status}: ${body}`);
  }

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Model API returned non-JSON response from ${modelUrl}: ${text.slice(0, 240)}`);
  }

  return {
    modelUrl,
    models: normalizeModelList(json)
  };
}

function getModelUrl(settings) {
  if (settings.modelUrl) return settings.modelUrl;
  if (!settings.chatUrl) return "";
  return settings.chatUrl.replace(/\/chat\/completions\/?$/, "/models");
}

function normalizeModelList(json) {
  if (Array.isArray(json?.data)) {
    return json.data
      .map((item) => normalizeModelName(item.id || item.name))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }

  if (Array.isArray(json?.models)) {
    return json.models
      .map((item) =>
        normalizeModelName(typeof item === "string" ? item : item.model || item.name || item.id)
      )
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }

  if (Array.isArray(json)) {
    return json
      .map((item) =>
        normalizeModelName(typeof item === "string" ? item : item.model || item.name || item.id)
      )
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }

  throw new Error("Unsupported model list response format.");
}

function normalizeModelName(name) {
  return String(name || "").replace(/^models\//, "");
}

async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_SETTINGS_KEY);
  return {
    ...InlineInsightDefaults.DEFAULT_SETTINGS,
    ...(data[STORAGE_SETTINGS_KEY] || {})
  };
}

async function buildCacheKey(settings, messages) {
  const input = JSON.stringify({
    chatUrl: settings.chatUrl,
    model: settings.model,
    targetLanguage: settings.targetLanguage,
    systemPrompt: settings.systemPrompt,
    questionDirections: settings.questionDirections,
    messages
  });
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readCache(key) {
  const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
  return data[STORAGE_CACHE_KEY]?.[key]?.text || "";
}

async function writeCache(key, text, maxEntries) {
  const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
  const cache = data[STORAGE_CACHE_KEY] || {};
  cache[key] = { text, updatedAt: Date.now() };

  const entries = Object.entries(cache).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const limited = Object.fromEntries(entries.slice(0, Number(maxEntries || 200)));
  await chrome.storage.local.set({ [STORAGE_CACHE_KEY]: limited });
}

function post(port, message) {
  try {
    port.postMessage(message);
  } catch {
    // The content script may have disappeared after navigation.
  }
}

function readableError(error) {
  if (error && error.name === "AbortError") return "Request aborted.";
  return error && error.message ? error.message : String(error);
}

function buildErrorPayload(error, settings) {
  return {
    message: readableError(error),
    status: error?.status || null,
    provider: settings?.provider || "",
    model: settings?.model || "",
    endpoint: error?.endpoint || settings?.chatUrl || "",
    hint: getErrorHint(error)
  };
}

function getErrorHint(error) {
  const status = error?.status;
  const message = readableError(error);
  if (status === 401 || status === 403) return "请检查 API Key、provider 和模型权限。";
  if (status === 404) return "请检查 Chat URL 和模型名是否匹配该 provider。";
  if (status === 429) return "请求过于频繁或额度不足，请稍后重试或更换模型。";
  if (/Failed to fetch|NetworkError|ERR_CONNECTION_REFUSED/i.test(message)) {
    return "网络请求失败；如果是本地模型，请确认本地服务已启动。";
  }
  return "";
}
