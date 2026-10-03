import { aiJson, aiStreamLines, desktopAiApi } from "./transport.js";

/**
 * Bring-your-own-key online providers. All presets speak the OpenAI chat-completions format
 * except Anthropic, which uses its Messages API.
 */
export const ONLINE_PROVIDERS = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    company: "Google",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-3.8-flash",
    keyUrl: "https://aistudio.google.com/apikey",
    keyHint: "Free key from Google AI Studio",
    freeTierWarning:
      "Free Gemini keys let Google read and learn from your text. Don't use Online AI for patient or private documents.",
    jsonMode: "json_schema",
    contextTokens: 32000,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    company: "OpenAI",
    url: "https://api.openai.com/v1/chat/completions",
    defaultModel: "gpt-5-mini",
    keyUrl: "https://platform.openai.com/api-keys",
    keyHint: "Paid key from platform.openai.com",
    jsonMode: "json_object",
    contextTokens: 32000,
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    company: "Anthropic",
    url: "https://api.anthropic.com/v1/messages",
    defaultModel: "claude-haiku-4-5",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyHint: "Paid key from console.anthropic.com",
    api: "anthropic",
    contextTokens: 32000,
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    company: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "openrouter/auto",
    keyUrl: "https://openrouter.ai/keys",
    keyHint: "Key from openrouter.ai (some models are free)",
    jsonMode: "json_object",
    contextTokens: 32000,
  },
  custom: {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    company: "your configured server",
    url: "",
    defaultModel: "gpt-4o-mini",
    keyHint: "Endpoint URL and optional bearer token",
    contextTokens: 12000,
  },
};

export function getOnlineProvider(id) {
  return ONLINE_PROVIDERS[id] || ONLINE_PROVIDERS.gemini;
}

/** Reasoning models reject a custom temperature. */
function supportsTemperature(model) {
  return !/^(gpt-5|o\d|gpt-6)/i.test(String(model || ""));
}

export function resolveOnlineUrl(provider, config = {}) {
  if (provider.id === "custom") return String(config.aiApiUrl || "").trim();
  return provider.url;
}

/** Browser/Android key storage (the desktop app keeps keys encrypted in the main process). */
export function browserKeyFor(providerId, config = {}) {
  const keys = config.aiApiKeys && typeof config.aiApiKeys === "object" ? config.aiApiKeys : {};
  if (keys[providerId]) return keys[providerId];
  // Older builds sent the account auth token with the custom aiApiUrl.
  if (providerId === "custom") return config.authToken || "";
  return "";
}

export async function hasOnlineKey(providerId, config = {}) {
  const api = desktopAiApi();
  if (api?.aiKeyStatus) {
    try {
      const status = await api.aiKeyStatus();
      if (status?.[providerId]) return true;
    } catch {
      /* fall back to browser storage */
    }
  }
  if (providerId === "custom") return Boolean(String(config.aiApiUrl || "").trim());
  return Boolean(browserKeyFor(providerId, config));
}

function buildRequest(provider, model, { system, user, stream, json, schema, temperature, maxTokens }) {
  if (provider.api === "anthropic") {
    return {
      model,
      max_tokens: maxTokens || 2048,
      stream,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: user }],
      ...(temperature != null ? { temperature } : {}),
    };
  }
  const body = {
    model,
    stream,
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }],
  };
  if (temperature != null && supportsTemperature(model)) body.temperature = temperature;
  if (maxTokens) body.max_completion_tokens = maxTokens;
  if (json && provider.jsonMode === "json_schema" && schema) {
    body.response_format = { type: "json_schema", json_schema: { name: "result", schema } };
  } else if (json && provider.jsonMode) {
    body.response_format = { type: "json_object" };
  }
  return body;
}

function requestHeaders(provider) {
  if (provider.api === "anthropic") {
    return { "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
  }
  return {};
}

function authFields(provider, config) {
  if (desktopAiApi()) {
    // The main process injects the stored key; legacy custom token rides along if no key is stored.
    return { provider: provider.id, token: provider.id === "custom" ? browserKeyFor("custom", config) || undefined : undefined };
  }
  const key = browserKeyFor(provider.id, config);
  if (provider.api === "anthropic") return { headers: key ? { "x-api-key": key } : {} };
  return { token: key || undefined };
}

/** Language-model engine for an online provider. */
export function makeOnlineEngine({ providerId, model, config = {} }) {
  const provider = getOnlineProvider(providerId);
  const url = resolveOnlineUrl(provider, config);
  const chosenModel = model || (provider.id === "custom" ? config.aiModel : "") || provider.defaultModel;
  return {
    id: "online",
    label: provider.label,
    company: provider.company,
    provider: provider.id,
    model: chosenModel,
    contextTokens: provider.contextTokens,
    local: false,
    async chat({ system, user, onToken, signal, json, schema, temperature = 0.2, maxTokens }) {
      if (!url) throw new Error("Online AI has no endpoint URL. Set it in AI settings.");
      const auth = authFields(provider, config);
      let full = "";
      let serverError = "";
      await aiStreamLines(
        {
          target: "online",
          url,
          signal,
          label: `${provider.label} failed`,
          provider: auth.provider,
          token: auth.token,
          headers: { ...requestHeaders(provider), ...(auth.headers || {}) },
          // No tight reply cap online: reasoning models spend part of it before writing any JSON.
          body: buildRequest(provider, chosenModel, { system, user, stream: true, json, schema, temperature, maxTokens: maxTokens ? Math.max(4096, maxTokens) : undefined }),
        },
        (line) => {
          if (!line.startsWith("data:")) return;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") return;
          let msg;
          try {
            msg = JSON.parse(data);
          } catch {
            return;
          }
          if (msg.error) {
            serverError = msg.error.message || String(msg.error);
            return;
          }
          const delta =
            provider.api === "anthropic"
              ? msg.type === "content_block_delta"
                ? msg.delta?.text || ""
                : ""
              : msg.choices?.[0]?.delta?.content || "";
          if (delta) {
            full += delta;
            onToken?.(delta, full);
          }
        },
      );
      if (serverError) throw new Error(`${provider.label}: ${serverError}`);
      if (!full.trim()) throw new Error(`${provider.label} returned an empty response.`);
      return full;
    },
  };
}

/**
 * Send a tiny request so a wrong key shows up on the setup screen, not on first real use.
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function testOnlineKey({ providerId, model, config = {} }) {
  const provider = getOnlineProvider(providerId);
  const url = resolveOnlineUrl(provider, config);
  if (!url) return { ok: false, message: "Enter the endpoint URL first." };
  const chosenModel = model || provider.defaultModel;
  const auth = authFields(provider, config);
  try {
    const data = await aiJson({
      target: "online",
      url,
      method: "POST",
      timeoutMs: 30000,
      label: "Key test failed",
      provider: auth.provider,
      token: auth.token,
      headers: { ...requestHeaders(provider), ...(auth.headers || {}) },
      body: buildRequest(provider, chosenModel, {
        user: "Reply with the single word OK.",
        stream: false,
        maxTokens: provider.api === "anthropic" ? 16 : undefined,
      }),
    });
    const reply =
      data?.choices?.[0]?.message?.content ?? data?.content?.[0]?.text ?? data?.output_text ?? "";
    return { ok: true, message: `Key works (${provider.label}, ${chosenModel})${reply ? `: “${String(reply).trim().slice(0, 40)}”` : "."}` };
  } catch (err) {
    return { ok: false, message: err?.message || String(err) };
  }
}
