const STOPWORDS = new Set(
  `a an the and or but if in on at to for of as is are was were be been being this that these those it its with from by into about over after before between under again further then once here there when where why how all any both each few more most other some such no nor not only own same so than too very can will just should now you your we our they their he she him her what which who whom`.split(
    /\s+/,
  ),
);

function normalizeWhitespace(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

export function requireConsent(consentGiven) {
  if (!consentGiven) throw new Error("AI action requires explicit consent before processing document text.");
}

export function splitSentences(text) {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 || /[.!?]$/.test(s));
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function topKeywords(text, limit = 8) {
  const counts = new Map();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function scoreSentence(sentence, docFreq) {
  const tokens = tokenize(sentence);
  if (!tokens.length) return 0;
  let score = 0;
  for (const token of tokens) score += docFreq.get(token) || 0;
  // Prefer mid-length informative sentences
  const len = sentence.length;
  const lengthBonus = len > 40 && len < 280 ? 1.15 : len >= 280 ? 0.85 : 0.95;
  return (score / tokens.length) * lengthBonus;
}

/** Extractive summary ranked by keyword frequency (offline, no LLM). */
export function summarizeText(text, maxSentences = 5) {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) {
    return {
      mode: "local-extractive",
      text: "No extractable text found. Run OCR on scanned pages, then try again.",
      empty: true,
    };
  }
  const sentences = splitSentences(cleaned);
  if (!sentences.length) {
    return {
      mode: "local-extractive",
      text: cleaned.slice(0, 800),
      empty: false,
    };
  }
  const docFreq = new Map();
  for (const token of tokenize(cleaned)) docFreq.set(token, (docFreq.get(token) || 0) + 1);

  const ranked = sentences
    .map((sentence, index) => ({ sentence, index, score: scoreSentence(sentence, docFreq) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(1, maxSentences))
    .sort((a, b) => a.index - b.index);

  const keywords = topKeywords(cleaned, 6)
    .map((k) => k.word)
    .join(", ");
  const body = ranked.map((r) => r.sentence).join(" ");
  return {
    mode: "local-extractive",
    text: `Key terms: ${keywords || "(none)"}\n\nSummary:\n${body}`,
    empty: false,
    sentenceCount: sentences.length,
  };
}

export function explainSelection(text) {
  const snippet = normalizeWhitespace(text);
  if (!snippet) {
    return {
      mode: "local-analysis",
      text: "No text selected. Select text in the PDF (Highlight or Select tool with text layer), then Explain.",
      empty: true,
    };
  }
  const words = tokenize(snippet);
  const keywords = topKeywords(snippet, 8);
  const sentences = splitSentences(snippet);
  const approxReadingSec = Math.max(1, Math.round(words.length / 3.5));
  const lines = [
    `Length: ${snippet.length} characters · ~${words.length} content words · ${sentences.length || 1} sentence(s).`,
    `Approx. reading time: ~${approxReadingSec}s.`,
    keywords.length ? `Main terms: ${keywords.map((k) => `${k.word} (${k.count})`).join(", ")}.` : "Main terms: (sparse text).",
    "",
    "Plain reading of the selection:",
    snippet.length > 900 ? `${snippet.slice(0, 900)}…` : snippet,
  ];
  return { mode: "local-analysis", text: lines.join("\n"), empty: false };
}

/** Very small offline glossary for demo languages; otherwise asks for cloud / browser Translator. */
const GLOSSARY = {
  es: {
    the: "el/la",
    and: "y",
    of: "de",
    to: "a",
    in: "en",
    for: "para",
    with: "con",
    is: "es",
    are: "son",
    this: "este/esta",
    that: "ese/esa",
    document: "documento",
    page: "página",
    contract: "contrato",
    payment: "pago",
    date: "fecha",
    name: "nombre",
    address: "dirección",
    please: "por favor",
    thank: "gracias",
    yes: "sí",
    no: "no",
  },
  fr: {
    the: "le/la",
    and: "et",
    of: "de",
    to: "à",
    in: "dans",
    for: "pour",
    with: "avec",
    is: "est",
    are: "sont",
    this: "ce/cette",
    document: "document",
    page: "page",
    contract: "contrat",
    payment: "paiement",
    date: "date",
    name: "nom",
    please: "s'il vous plaît",
    thank: "merci",
    yes: "oui",
    no: "non",
  },
  de: {
    the: "der/die/das",
    and: "und",
    of: "von",
    to: "zu",
    in: "in",
    for: "für",
    with: "mit",
    is: "ist",
    are: "sind",
    this: "dieser/diese",
    document: "Dokument",
    page: "Seite",
    contract: "Vertrag",
    payment: "Zahlung",
    date: "Datum",
    name: "Name",
    please: "bitte",
    thank: "danke",
    yes: "ja",
    no: "nein",
  },
};

function glossaryTranslate(text, targetLang) {
  const map = GLOSSARY[targetLang];
  if (!map) return null;
  return text.replace(/\b([A-Za-z']+)\b/g, (word) => {
    const key = word.toLowerCase();
    const hit = map[key];
    if (!hit) return word;
    if (word[0] === word[0].toUpperCase()) return hit.charAt(0).toUpperCase() + hit.slice(1);
    return hit;
  });
}

export async function translateSelection(text, targetLang = "es") {
  const snippet = normalizeWhitespace(text);
  const lang = String(targetLang || "es").toLowerCase().slice(0, 8);
  if (!snippet) {
    return {
      mode: "none",
      text: "No text selected. Select PDF text first, then Translate.",
      empty: true,
    };
  }

  // Chrome built-in Translator API when available (bounded — can hang in some hosts)
  if (typeof Translator !== "undefined") {
    try {
      const availability = await Promise.race([
        Translator.availability({ sourceLanguage: "en", targetLanguage: lang }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.availability timeout")), 2500)),
      ]);
      if (availability === "available" || availability === "downloadable") {
        const translator = await Promise.race([
          Translator.create({ sourceLanguage: "en", targetLanguage: lang }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.create timeout")), 2500)),
        ]);
        const translated = await Promise.race([
          translator.translate(snippet.slice(0, 4000)),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.translate timeout")), 4000)),
        ]);
        return { mode: "browser-translator", text: translated, empty: false };
      }
    } catch {
      /* fall through to glossary / unavailable */
    }
  }

  const glossed = glossaryTranslate(snippet, lang);
  if (glossed) {
    return {
      mode: "local-glossary",
      text: `Local glossary translation (${lang}) — common words only; not a full translator.\n\n${glossed}`,
      empty: false,
    };
  }

  return {
    mode: "unavailable",
    text: `No offline translator for "${lang}". Configure aiApiUrl for cloud translate, or use a browser with the Translator API (Chrome).`,
    empty: false,
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function shortenForPrompt(sentence, max = 220) {
  const s = normalizeWhitespace(sentence);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function formatQuestionsOutput(order, questions) {
  const label =
    order === 1 ? "1st order — recall / define" : order === 2 ? "2nd order — compare / explain" : "3rd order — apply / predict";
  if (!questions.length) {
    return {
      mode: "local-questions",
      text: "Not enough extractable text to build questions. Open a text PDF or run OCR, then try again.",
      empty: true,
      order,
      questions: [],
    };
  }
  const body = questions
    .map((q, i) => {
      const hint = q.answerHint ? `\n   Hint: ${shortenForPrompt(q.answerHint, 180)}` : "";
      return `${i + 1}. ${q.prompt}${hint}`;
    })
    .join("\n\n");
  return {
    mode: "local-questions",
    text: `Generated questions (${label}):\n\n${body}`,
    empty: false,
    order,
    questions,
  };
}

/**
 * Offline ordered study questions from document text.
 * @param {string} text
 * @param {{ order?: 1|2|3, count?: number }} [options]
 *   - order 1: recall / definition from keywords + stems
 *   - order 2: compare / explain / mechanism from adjacent sentences
 *   - order 3: apply / predict / what-if from multi-sentence bundles
 * @returns {{ mode: string, text: string, empty: boolean, order: number, questions: Array<{order:number,prompt:string,focus?:string,answerHint?:string}> }}
 */
export function generateQuestions(text, options = {}) {
  const order = clampInt(options.order, 1, 3, 1);
  const count = clampInt(options.count, 1, 20, 5);
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) {
    return {
      mode: "local-questions",
      text: "No extractable text found. Run OCR on scanned pages, then try again.",
      empty: true,
      order,
      questions: [],
    };
  }

  const sentences = splitSentences(cleaned);
  const questions = [];

  if (order === 1) {
    const stems = [
      (kw) => `What is “${kw}”?`,
      (kw) => `Define “${kw}” in the context of this document.`,
      (kw) => `Recall: what does “${kw}” refer to here?`,
      (kw) => `In one sentence, explain what “${kw}” means.`,
    ];
    const keywords = topKeywords(cleaned, Math.max(count * 2, 8));
    for (const { word } of keywords) {
      if (questions.length >= count) break;
      const supporting = sentences.find((s) => tokenize(s).includes(word));
      questions.push({
        order: 1,
        prompt: stems[questions.length % stems.length](word),
        focus: word,
        answerHint: supporting || undefined,
      });
    }
    // Fallback: stem from sentences when keyword harvest is thin
    for (const sentence of sentences) {
      if (questions.length >= count) break;
      const kw = topKeywords(sentence, 1)[0]?.word;
      if (!kw || questions.some((q) => q.focus === kw)) continue;
      questions.push({
        order: 1,
        prompt: `According to the text, what is the key idea about “${kw}”?`,
        focus: kw,
        answerHint: sentence,
      });
    }
  } else if (order === 2) {
    const stems = [
      (a, b) => `Explain how these ideas connect:\n   A) ${a}\n   B) ${b}`,
      (a, b) => `Compare or contrast:\n   • ${a}\n   • ${b}`,
      (a, b) => `What mechanism or relationship links statement A to B?\n   A) ${a}\n   B) ${b}`,
    ];
    for (let i = 0; i < sentences.length - 1 && questions.length < count; i += 1) {
      const a = shortenForPrompt(sentences[i], 160);
      const b = shortenForPrompt(sentences[i + 1], 160);
      const aTokens = new Set(tokenize(sentences[i]));
      const bTokens = tokenize(sentences[i + 1]);
      const overlap = bTokens.filter((t) => aTokens.has(t)).length;
      // Prefer adjacent pairs that share terms or are both substantial
      if (overlap === 0 && (a.length < 40 || b.length < 40) && sentences.length > 4) {
        if (i % 2 === 1) continue;
      }
      questions.push({
        order: 2,
        prompt: stems[questions.length % stems.length](a, b),
        focus: [...aTokens].slice(0, 3).join(", ") || undefined,
        answerHint: `${sentences[i]} ${sentences[i + 1]}`,
      });
    }
  } else {
    const stems = [
      (bundle) => `Apply this passage to a new situation. What would change?\n   ${bundle}`,
      (bundle) => `What-if: if one assumption in this passage were false, what would you predict?\n   ${bundle}`,
      (bundle) => `Predict an outcome or next step based on this evidence:\n   ${bundle}`,
      (bundle) => `How would you use this information to solve a practical problem?\n   ${bundle}`,
    ];
    const maxStart = Math.max(0, sentences.length - 2);
    const step = maxStart + 1 > count ? Math.max(1, Math.floor((maxStart + 1) / count)) : 1;
    for (let i = 0; i <= maxStart && questions.length < count; i += step) {
      const chunk = sentences.slice(i, Math.min(i + 3, sentences.length));
      if (chunk.length < 2) break;
      const bundle = chunk.map((s) => shortenForPrompt(s, 120)).join(" ");
      questions.push({
        order: 3,
        prompt: stems[questions.length % stems.length](bundle),
        focus: topKeywords(chunk.join(" "), 2)
          .map((k) => k.word)
          .join(", "),
        answerHint: chunk.join(" "),
      });
    }
  }

  return formatQuestionsOutput(order, questions.slice(0, count));
}

/** Keyword retrieval Q&A over document text (offline). */
export function answerQuestionLocal(question, corpusText, options = {}) {
  const q = normalizeWhitespace(question);
  const corpus = normalizeWhitespace(corpusText);
  if (!q) {
    return { mode: "local-qa", text: "Type a question first.", empty: true };
  }
  if (!corpus) {
    return {
      mode: "local-qa",
      text: "No document text available. Open a PDF with a text layer or run OCR.",
      empty: true,
    };
  }
  const qTokens = new Set(tokenize(q));
  if (!qTokens.size) {
    return { mode: "local-qa", text: "Could not parse the question into searchable terms.", empty: true };
  }
  const sentences = splitSentences(corpus);
  const scored = sentences
    .map((sentence, index) => {
      const tokens = tokenize(sentence);
      let hits = 0;
      for (const t of tokens) if (qTokens.has(t)) hits += 1;
      return { sentence, index, score: hits };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, options.limit || 4);

  if (!scored.length) {
    return {
      mode: "local-qa",
      text: `No strong matches for “${q}”. Try different keywords, or enable cloud AI for deeper answers.`,
      empty: false,
    };
  }
  const answer = scored.map((s, i) => `${i + 1}. ${s.sentence}`).join("\n\n");
  return {
    mode: "local-qa",
    text: `Question: ${q}\n\nRelevant passages:\n\n${answer}`,
    empty: false,
  };
}

export function makeCloudAiAdapter(config = {}) {
  return {
    async chat({ system, user, temperature = 0.2 }) {
      if (!config.aiApiUrl) {
        throw new Error("Cloud AI is not configured. Set aiApiUrl in Account → Advanced.");
      }
      if (!navigator.onLine) throw new Error("You appear offline. Cloud AI needs a network connection.");

      const headers = { "Content-Type": "application/json" };
      if (config.authToken) headers.Authorization = `Bearer ${config.authToken}`;

      const body = {
        model: config.aiModel || "gpt-4o-mini",
        temperature,
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: user },
        ],
      };

      let res;
      try {
        res = await fetch(config.aiApiUrl, { method: "POST", headers, body: JSON.stringify(body) });
      } catch (error) {
        throw new Error(`Cloud AI request failed: ${error?.message || "network error"}`);
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`Cloud AI failed (HTTP ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
      }
      const data = await res.json();
      const text =
        data?.choices?.[0]?.message?.content ||
        data?.output_text ||
        data?.content ||
        data?.text ||
        "";
      if (!String(text).trim()) throw new Error("Cloud AI returned an empty response.");
      return { mode: "cloud-llm", text: String(text).trim(), empty: false, raw: data };
    },
  };
}

export async function runAiAction({
  action,
  text,
  question,
  targetLang,
  preferCloud,
  config,
  order,
  count,
}) {
  const adapter = makeCloudAiAdapter(config || {});
  const onlineModulesOk = Boolean(
    config?.enableOnlineModules || config?.onlineModulesEnabled,
  );
  const canCloud = Boolean(
    preferCloud && config?.aiApiUrl && navigator.onLine && onlineModulesOk,
  );

  if (action === "summarize") {
    if (canCloud) {
      try {
        return await adapter.chat({
          system: "Summarize the document clearly in concise bullet points. Be factual.",
          user: text.slice(0, 12000),
        });
      } catch (error) {
        const local = summarizeText(text, 5);
        return { ...local, text: `${local.text}\n\n(Cloud AI unavailable: ${error.message})` };
      }
    }
    return summarizeText(text, 5);
  }

  if (action === "explain") {
    if (canCloud) {
      try {
        return await adapter.chat({
          system: "Explain the selected text in plain language for a busy professional.",
          user: text.slice(0, 8000),
        });
      } catch (error) {
        const local = explainSelection(text);
        return { ...local, text: `${local.text}\n\n(Cloud AI unavailable: ${error.message})` };
      }
    }
    return explainSelection(text);
  }

  if (action === "translate") {
    if (canCloud) {
      try {
        return await adapter.chat({
          system: `Translate the user's text into ${targetLang}. Return only the translation.`,
          user: text.slice(0, 8000),
        });
      } catch (error) {
        const local = await translateSelection(text, targetLang);
        return { ...local, text: `${local.text}\n\n(Cloud AI unavailable: ${error.message})` };
      }
    }
    return translateSelection(text, targetLang);
  }

  if (action === "ask") {
    if (canCloud) {
      try {
        return await adapter.chat({
          system: "Answer using only the provided document text. If unknown, say you cannot find it.",
          user: `Document:\n${text.slice(0, 10000)}\n\nQuestion: ${question}`,
        });
      } catch (error) {
        const local = answerQuestionLocal(question, text);
        return { ...local, text: `${local.text}\n\n(Cloud AI unavailable: ${error.message})` };
      }
    }
    return answerQuestionLocal(question, text);
  }

  if (action === "questions") {
    const qOrder = clampInt(order, 1, 3, 1);
    const qCount = clampInt(count, 1, 20, 5);
    const orderLabel =
      qOrder === 1
        ? "1st-order recall/definition"
        : qOrder === 2
          ? "2nd-order compare/explain/mechanism"
          : "3rd-order apply/predict/what-if";
    if (canCloud) {
      try {
        return await adapter.chat({
          system: `Generate exactly ${qCount} ${orderLabel} study questions from the document. Number them. Do not invent facts not supported by the text.`,
          user: text.slice(0, 10000),
        });
      } catch (error) {
        const local = generateQuestions(text, { order: qOrder, count: qCount });
        return { ...local, text: `${local.text}\n\n(Cloud AI unavailable: ${error.message})` };
      }
    }
    return generateQuestions(text, { order: qOrder, count: qCount });
  }

  throw new Error(`Unknown AI action: ${action}`);
}
