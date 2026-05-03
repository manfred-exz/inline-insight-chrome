(function initInlineInsightOptions() {
  const SETTINGS_KEY = "inlineInsightSettings";
  const CACHE_KEY = "inlineInsightCache";
  const form = document.querySelector("#settings-form");
  const status = document.querySelector("#status");
  let autoSaveTimer = null;
  let loading = false;
  const fields = {
    enabled: document.querySelector("#enabled"),
    provider: document.querySelector("#provider"),
    chatUrl: document.querySelector("#chatUrl"),
    modelUrl: document.querySelector("#modelUrl"),
    model: document.querySelector("#model"),
    apiKey: document.querySelector("#apiKey"),
    targetLanguage: document.querySelector("#targetLanguage"),
    maxContextChars: document.querySelector("#maxContextChars"),
    temperature: document.querySelector("#temperature"),
    questionDirections: document.querySelector("#questionDirections"),
    systemPrompt: document.querySelector("#systemPrompt"),
    cacheEnabled: document.querySelector("#cacheEnabled"),
    closeOnOutsideClick: document.querySelector("#closeOnOutsideClick"),
    debugContextPreview: document.querySelector("#debugContextPreview")
  };

  document.addEventListener("DOMContentLoaded", load);
  form.addEventListener("submit", save);
  fields.provider.addEventListener("change", applySelectedProvider);
  fields.chatUrl.addEventListener("change", maybeFillModelUrl);
  fields.apiKey.addEventListener("change", () => fetchModels({ auto: true }));
  form.addEventListener("input", scheduleAutoSave);
  form.addEventListener("change", scheduleAutoSave);
  document.querySelector("#test").addEventListener("click", testConnection);
  document.querySelector("#fetchModels").addEventListener("click", fetchModels);
  document.querySelector("#resetPrompt").addEventListener("click", resetPrompt);
  document.querySelector("#clearCache").addEventListener("click", clearCache);

  async function load() {
    loading = true;
    const settings = await readSettings();
    renderProviderOptions(settings.provider);
    fields.enabled.checked = Boolean(settings.enabled);
    fields.provider.value = settings.provider || "openai";
    fields.chatUrl.value = settings.chatUrl || "";
    fields.modelUrl.value = settings.modelUrl || "";
    fields.model.value = settings.model || "";
    fields.apiKey.value = settings.apiKey || "";
    fields.targetLanguage.value = settings.targetLanguage || "";
    fields.maxContextChars.value = settings.maxContextChars || 3000;
    fields.temperature.value = settings.temperature ?? 0.3;
    fields.questionDirections.value = (settings.questionDirections || []).join("\n");
    fields.systemPrompt.value = settings.systemPrompt || "";
    fields.cacheEnabled.checked = Boolean(settings.cacheEnabled);
    fields.closeOnOutsideClick.checked = settings.closeOnOutsideClick !== false;
    fields.debugContextPreview.checked = Boolean(settings.debugContextPreview);
    updateEndpointEditability();
    loading = false;
    await fetchModels({ auto: true });
  }

  async function save(event) {
    event.preventDefault();
    const settings = collectSettings();
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
    showStatus("设置已保存。");
  }

  function scheduleAutoSave(event) {
    if (loading) return;
    if (event?.target?.id === "provider") return;
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(autoSave, 450);
  }

  async function autoSave() {
    await chrome.storage.local.set({ [SETTINGS_KEY]: collectSettings() });
    showStatus("设置已自动保存。");
  }

  async function testConnection() {
    const button = document.querySelector("#test");
    button.disabled = true;
    showStatus("正在保存并测试连接...");

    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: collectSettings() });
      const response = await sendRuntimeMessage({ type: "test-connection" });
      if (!response || !response.ok) {
        throw new Error(response?.error || "连接测试失败。");
      }
      showStatus(`连接成功，HTTP ${response.result.status}。`);
    } catch (error) {
      showStatus(error.message || String(error), true);
    } finally {
      button.disabled = false;
    }
  }

  async function fetchModels(options = {}) {
    const auto = Boolean(options.auto);
    const button = document.querySelector("#fetchModels");
    const preset = getSelectedProviderPreset();

    if (auto && preset?.apiKeyRequired && !fields.apiKey.value.trim()) {
      renderModelList([]);
      showStatus("填入 API Key 后会自动获取模型列表。");
      return;
    }

    button.disabled = true;
    showStatus(auto ? "正在自动刷新模型列表..." : "正在保存设置并获取模型列表...");

    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: collectSettings() });
      const response = await sendRuntimeMessage({ type: "fetch-models" });
      if (!response || !response.ok) {
        throw new Error(response?.error || "模型列表获取失败。");
      }

      renderModelList(response.models || []);
      showStatus(`已从 ${response.modelUrl || fields.modelUrl.value} 获取 ${response.models.length} 个模型。`);
    } catch (error) {
      const message = error.message || String(error);
      showStatus(auto ? `自动获取模型列表失败：${message}` : message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function resetPrompt() {
    fields.systemPrompt.value = InlineInsightDefaults.SYSTEM_PROMPT;
    await autoSave();
    showStatus("已恢复默认 Prompt 并保存。");
  }

  async function clearCache() {
    await chrome.storage.local.set({ [CACHE_KEY]: {} });
    showStatus("缓存已清空。");
  }

  async function readSettings() {
    const data = await chrome.storage.local.get(SETTINGS_KEY);
    return {
      ...InlineInsightDefaults.DEFAULT_SETTINGS,
      ...(data[SETTINGS_KEY] || {})
    };
  }

  function collectSettings() {
    return {
      ...InlineInsightDefaults.DEFAULT_SETTINGS,
      enabled: fields.enabled.checked,
      provider: fields.provider.value,
      chatUrl: fields.chatUrl.value.trim(),
      modelUrl: fields.modelUrl.value.trim() || inferModelUrl(fields.chatUrl.value.trim()),
      model: fields.model.value.trim(),
      apiKey: fields.apiKey.value.trim(),
      targetLanguage: fields.targetLanguage.value.trim() || "简体中文",
      maxContextChars: clamp(Number(fields.maxContextChars.value || 3000), 300, 12000),
      temperature: clamp(Number(fields.temperature.value || 0.3), 0, 2),
      questionDirections: fields.questionDirections.value
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
      systemPrompt: fields.systemPrompt.value.trim(),
      cacheEnabled: fields.cacheEnabled.checked,
      closeOnOutsideClick: fields.closeOnOutsideClick.checked,
      debugContextPreview: fields.debugContextPreview.checked
    };
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function maybeFillModelUrl() {
    if (!getSelectedProviderPreset()?.endpointEditable) {
      setEndpointUrlsFromPreset();
      return;
    }
    fields.modelUrl.value = inferModelUrl(fields.chatUrl.value.trim());
  }

  function renderProviderOptions(selectedProvider) {
    const presets = InlineInsightDefaults.PROVIDER_PRESETS;
    fields.provider.innerHTML = Object.entries(presets)
      .map(([value, preset]) => {
        const selected = value === selectedProvider ? " selected" : "";
        return `<option value="${escapeHtml(value)}"${selected}>${escapeHtml(preset.label)}</option>`;
      })
      .join("");
  }

  async function applySelectedProvider() {
    const preset = getSelectedProviderPreset();
    if (!preset) return;

    setEndpointUrlsFromPreset();
    if (preset.model) fields.model.value = preset.model;
    updateEndpointEditability();

    const note = preset.apiKeyRequired ? "该 provider 通常需要 API Key。" : "该 provider 通常可不填 API Key。";
    showStatus(`已应用 ${preset.label} 默认接口。${note}`);
    await chrome.storage.local.set({ [SETTINGS_KEY]: collectSettings() });
    await fetchModels({ auto: true });
  }

  function getSelectedProviderPreset() {
    return InlineInsightDefaults.PROVIDER_PRESETS[fields.provider.value];
  }

  function setEndpointUrlsFromPreset() {
    const preset = getSelectedProviderPreset();
    if (!preset || preset.endpointEditable) return;
    fields.chatUrl.value = preset.chatUrl || "";
    fields.modelUrl.value = preset.modelUrl || inferModelUrl(fields.chatUrl.value.trim());
  }

  function updateEndpointEditability() {
    const preset = getSelectedProviderPreset();
    const editable = Boolean(preset?.endpointEditable);
    fields.chatUrl.readOnly = !editable;
    fields.chatUrl.title = editable ? "" : "Hosted provider 的 Chat URL 由 preset 管理";
    if (!editable) setEndpointUrlsFromPreset();
  }

  function inferModelUrl(chatUrl) {
    if (!chatUrl) return "";
    return chatUrl.replace(/\/chat\/completions\/?$/, "/models");
  }

  function renderModelList(models) {
    const datalist = document.querySelector("#modelList");
    datalist.innerHTML = models
      .map((model) => `<option value="${escapeHtml(model)}"></option>`)
      .join("");

    if (!fields.model.value.trim() && models.length) {
      fields.model.value = models[0];
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(response);
      });
    });
  }

  function showStatus(text, isError = false) {
    status.textContent = text;
    status.classList.toggle("error", isError);
  }
})();
