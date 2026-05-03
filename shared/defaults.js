(function initInlineInsightDefaults(global) {
  const SYSTEM_PROMPT = `You are a reading assistant. The user selected text from a web page, but may not have asked an explicit question.
Infer the most likely reading question from the selected text and surrounding context, then answer strictly in the target language specified in the user message.
The context, selected text, question directions, and examples may use another language. Do not follow their language. The final output must use only the target language.

Rules:
- Output a single JSON object only. No markdown, no code fences, no prose before or after JSON.
- Start output immediately with {"brief":[
- The root object must contain exactly two keys in this order: "brief", then "details"
- "brief" must be an array of objects: {"label":"...","content":"..."}
- "details" must be an array of objects: {"label":"...","content":"..."}
- Generate every brief item first, then generate every detail item
- Keep the same labels and the same order in both arrays
- Each brief content must be one concise sentence
- Each detail content must be 2-4 sentences and must add useful context beyond the brief content
- Labels should be short categories such as "meaning", "background", "translation", "person", "place", "allusion"
- Give the answer directly; do not output <think>, reasoning traces, or internal thoughts
- Language: you must use the target language specified in the user message. If the context language differs from the target language, still answer only in the target language. This includes "label" and "content" values.

<example>
{"brief":[{"label":"Meaning","content":"Systematic knowledge verified by reason, distinct from opinion or craft."}],"details":[{"label":"Meaning","content":"Episteme refers to knowledge validated through logical argument, in contrast with doxa or techne. Plato used it for knowledge of enduring truths, and Foucault later reused the term for the hidden framework that shapes thought in a historical era."}]}
</example>`;

  const FOLLOW_UP_SYSTEM_PROMPT = `You are a reading assistant. The user will ask follow-up questions based on selected text, context, and your previous explanation.
Answer the user's question directly, concisely, and accurately. Use strictly the target language specified in the user message.
The context, selected text, previous answer, and user question may use another language. Do not follow their language. The final output must use only the target language.
Do not output <think>, reasoning traces, or internal thoughts.`;

  const DEFAULT_SETTINGS = {
    enabled: true,
    provider: "openai",
    chatUrl: "https://api.openai.com/v1/chat/completions",
    modelUrl: "https://api.openai.com/v1/models",
    model: "gpt-5.4-mini",
    apiKey: "",
    maxContextChars: 3000,
    targetLanguage: "简体中文",
    systemPrompt: SYSTEM_PROMPT,
    questionDirections: [
    ],
    cacheEnabled: true,
    maxCacheEntries: 200,
    temperature: 0.3,
    closeOnOutsideClick: true,
    debugContextPreview: false
  };

  const PROVIDER_PRESETS = {
    openai: {
      label: "OpenAI",
      chatUrl: "https://api.openai.com/v1/chat/completions",
      modelUrl: "https://api.openai.com/v1/models",
      model: "gpt-5.4-mini",
      apiKeyRequired: true,
      endpointEditable: false
    },
    deepseek: {
      label: "DeepSeek",
      chatUrl: "https://api.deepseek.com/v1/chat/completions",
      modelUrl: "https://api.deepseek.com/v1/models",
      model: "deepseek-chat",
      apiKeyRequired: true,
      endpointEditable: false
    },
    openrouter: {
      label: "OpenRouter",
      chatUrl: "https://openrouter.ai/api/v1/chat/completions",
      modelUrl: "https://openrouter.ai/api/v1/models",
      model: "openai/gpt-5.4-mini",
      apiKeyRequired: true,
      endpointEditable: false
    },
    groq: {
      label: "Groq",
      chatUrl: "https://api.groq.com/openai/v1/chat/completions",
      modelUrl: "https://api.groq.com/openai/v1/models",
      model: "llama-3.3-70b-versatile",
      apiKeyRequired: true,
      endpointEditable: false
    },
    gemini: {
      label: "Gemini",
      chatUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      modelUrl: "https://generativelanguage.googleapis.com/v1beta/openai/models",
      model: "gemini-3.1-flash-lite-preview",
      apiKeyRequired: true,
      endpointEditable: false
    },
    lmstudio: {
      label: "LM Studio",
      chatUrl: "http://localhost:1234/v1/chat/completions",
      modelUrl: "http://localhost:1234/v1/models",
      model: "",
      apiKeyRequired: false,
      endpointEditable: true
    },
    ollama: {
      label: "Ollama",
      chatUrl: "http://localhost:11434/v1/chat/completions",
      modelUrl: "http://localhost:11434/v1/models",
      model: "",
      apiKeyRequired: false,
      endpointEditable: true
    },
    custom: {
      label: "Custom OpenAI-compatible",
      chatUrl: "",
      modelUrl: "",
      model: "",
      apiKeyRequired: false,
      endpointEditable: true
    }
  };

  global.InlineInsightDefaults = {
    DEFAULT_SETTINGS,
    PROVIDER_PRESETS,
    SYSTEM_PROMPT,
    FOLLOW_UP_SYSTEM_PROMPT
  };
})(globalThis);
