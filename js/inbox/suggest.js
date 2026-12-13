/**
 * Suggest places for a capture (no AI, no network): cheap signals first, each with a reason in plain words.
 * Pure. Returns at most three suggestions, best first, as
 *   { action: "keep"|"todo"|"dest"|"note"|"folder", value, label, reason, score }
 * `value` is a destination object, a note/folder path, or "" for Keep / to-dos. Nothing here files anything:
 * the screen turns a tap on a suggestion into the same journaled action as the keys.
 */
import { parseHints } from "../capture/captureFormat.js";
import { acceptsKind } from "./destinations.js";

const STOP = new Set(["the", "and", "for", "with", "this", "that", "from", "about", "have", "into", "your", "http", "https", "www", "com", "note", "notes"]);
const words = (s) => (String(s || "").toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w));
const REMEMBER = /\b(remember|recommend(ed|ation)?|don'?t forget|idea|quote)\b/i;
const RECIPE = /\b(recipe|ingredients?|tablespoons?|teaspoons?|simmer|bake at|preheat)\b/i;
const STUDY = /\b(exam|quiz|lecture|flashcards?|anki|usmle|step ?[12]|boards?|pathway|mechanism|study|questions?)\b/i;
const SOCIAL = new Set(["instagram", "tiktok", "youtube", "x"]);

/**
 * @param {object} info parseCaptureItem result
 * @param {{ destinations?: object[], noteRels?: string[], folders?: string[], now?: Date }} ctx
 */
export function suggestPlaces(info, ctx = {}) {
  const { destinations = [], noteRels = [], folders = [], now = new Date() } = ctx;
  const out = [];
  const add = (s) => out.push(s);
  const kind = info.kind || "note";
  const text = `${info.title} ${info.body || ""}`;
  const unticked = /^\s*[-*]\s\[ \]\s/m.test(info.body || "");
  const day = parseHints(info.title, now, []).day;
  const destFor = (name) => destinations.find((d) => d.name === name);

  if (kind === "list" || unticked) add({ action: "todo", value: "", label: "Make to-dos", reason: "It has checklist lines.", score: 0.9 });
  else if (day) add({ action: "todo", value: "", label: "Make a to-do", reason: `It mentions a date (${day}).`, score: 0.75 });

  const link = kind === "link" || Boolean(info.url);
  if (link) {
    const social = info.labels.find((l) => SOCIAL.has(l));
    const liked = destFor("Liked");
    const reading = destFor("Reading list");
    if (social && liked) add({ action: "dest", value: liked, label: liked.name, reason: `A ${social} link, so it fits Liked.`, score: 0.78 });
    if (info.labels.includes("recipe") && liked) add({ action: "dest", value: liked, label: liked.name, reason: "It was read as a recipe.", score: 0.8 });
    if (reading) add({ action: "dest", value: reading, label: reading.name, reason: "It's a link to read later.", score: social ? 0.6 : 0.75 });
  }

  if (!link && REMEMBER.test(text) && info.body.length < 400) {
    const rem = destFor("Things to remember");
    if (rem) add({ action: "dest", value: rem, label: rem.name, reason: "It reads like something to remember.", score: 0.7 });
  }

  const recipes = destFor("Recipes");
  if (recipes && (info.labels.includes("recipe") || RECIPE.test(text))) {
    add({ action: "dest", value: recipes, label: recipes.name, reason: info.labels.includes("recipe") ? "It was read as a recipe." : "It mentions ingredients or cooking.", score: info.labels.includes("recipe") ? 0.85 : 0.68 });
  }
  const study = destFor("Study questions");
  if (study && STUDY.test(text)) add({ action: "dest", value: study, label: study.name, reason: "It looks like study material. Queue it for Make questions.", score: 0.72 });

  // Your own destinations: by kind, and by their name appearing in the capture.
  const textWords = new Set(words(text));
  for (const d of destinations) {
    if (["Things to remember", "Reading list", "Liked", "Study questions", "Recipes"].includes(d.name)) continue;
    const named = words(d.name).some((w) => textWords.has(w));
    if (named) add({ action: "dest", value: d, label: d.name, reason: `It mentions “${d.name}”.`, score: 0.8 });
    else if (!d.accepts.includes("any") && acceptsKind(d, kind)) add({ action: "dest", value: d, label: d.name, reason: `${d.name} takes ${kind}s.`, score: 0.5 });
  }

  // Similar places already in the vault: a note or folder whose name shares a word with the capture.
  const hit = (name) => words(name).filter((w) => textWords.has(w));
  const note = noteRels.map((r) => ({ r, h: hit(r.split("/").pop().replace(/\.md$/i, "")) })).filter((x) => x.h.length).sort((a, b) => b.h.length - a.h.length)[0];
  if (note) add({ action: "note", value: note.r, label: `Add to ${note.r.replace(/\.md$/i, "")}`, reason: `Shares “${note.h[0]}” with that note.`, score: 0.55 + Math.min(0.1, 0.05 * note.h.length) });
  const folder = folders.map((f) => ({ f, h: hit(f.split("/").pop()) })).filter((x) => x.h.length).sort((a, b) => b.h.length - a.h.length)[0];
  if (folder) add({ action: "folder", value: folder.f, label: `File in ${folder.f}`, reason: `Shares “${folder.h[0]}” with that folder.`, score: 0.52 });

  // Best score per place, top three. Keep is the quiet fallback, never ranked above a real match.
  const seen = new Set();
  const ranked = out
    .sort((a, b) => b.score - a.score)
    .filter((s) => {
      const key = `${s.action}:${s.value?.name || s.value}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
  if (ranked.length < 3) ranked.push({ action: "keep", value: "", label: "Keep it", reason: ranked.length ? "Nothing else fits better." : "Nothing matched, so Keep is the safe place.", score: 0.3 });
  return ranked;
}
