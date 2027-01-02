/** Settings > Updates: the "Update Kula" button. One press looks on GitHub and says what's new; the next updates and restarts. */
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || "", textContent: text || "" });

export function updateRows({ api, status }) {
  const row = el("div", "stRow"), words = el("div", "stText"), sub = el("div", "stSub", "Gets the newest Kula from GitHub."), side = el("div", "stControls"), list = el("ul", "stSub"), btn = el("button", "hkBtn primary", "Update Kula");
  btn.type = "button"; btn.id = "updateKulaBtn"; sub.id = "updateKulaText"; sub.setAttribute("role", "status"); list.id = "updateKulaList"; list.hidden = true; list.style.cssText = "margin:0;padding:4px 0 8px 20px;line-height:1.6";
  words.append(el("div", "stTitle", "Update Kula"), sub); side.append(btn); row.append(words, side);
  let ready = false;
  const say = (text, label, { on = true, next = false } = {}) => { sub.textContent = text; btn.textContent = label; btn.disabled = !on; ready = next; };
  btn.onclick = async () => {
    if (ready) {
      say("Downloading the update…", "Updating…", { on: false });
      const r = await api.kulaUpdateApply().catch((e) => ({ error: e.message }));
      if (r?.error) return say(r.error, "Try again");
      if (r?.opened) return say("The download page is open in your browser. Run the Setup file to update.", "Open download page", { next: true });
      list.hidden = true; status?.("Kula is updating.");
      return say("Kula will close, rebuild in a small window, and open again. It takes a minute or two.", "Updating…", { on: false });
    }
    list.hidden = true; say("Looking on GitHub…", "Checking…", { on: false });
    const r = await api.kulaUpdateCheck().catch((e) => ({ error: e.message }));
    if (r?.error) return say(r.error, "Try again");
    if (r.kind === "installed") return say("This copy was installed from the Setup file, so it updates by running the newest one.", "Open download page", { next: true });
    const n = r.changes.length + r.more;
    if (r.ahead && r.behind) return say("This computer has Kula changes that aren't on GitHub yet. Push them first, then update.", "Check again");
    list.replaceChildren(...r.changes.map((c) => el("li", "", c)), ...(r.more ? [el("li", "", `and ${r.more} more`)] : [])); list.hidden = !n;
    const back = r.switching ? ` This copy is on ${r.branch ? `the test version "${r.branch}"` : "an older version"}; updating moves it to the main one.` : "";
    if (n || r.switching) return say(`${n ? `${n} new ${n === 1 ? "change" : "changes"}:` : "Nothing newer on GitHub."}${back}`, "Update and restart", { next: true });
    if (r.unbuilt) return say("The newest version is downloaded. Restart to finish.", "Finish and restart", { next: true });
    return say(`Kula is up to date${r.version ? ` (${new Date(r.version).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })})` : ""}.`, "Check again");
  };
  return [row, list];
}
