import { el, iconSpan, icons, folderTile, fileRow, fileCard, jumpChip, showMenu } from "../../js/home/homeView.js";

const params = new URLSearchParams(location.search);
const view = params.get("view") || "list";
if (params.get("dark")) document.body.classList.add("dark");

const page = (c1, c2) => "data:image/svg+xml;utf8," + encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='160'><rect width='120' height='160' fill='#fbfaf6'/><rect x='12' y='14' width='64' height='8' rx='2' fill='${c1}'/>${[0,1,2,3,4,5,6,7,8].map(i=>`<rect x='12' y='${34+i*10}' width='${96-(i%3)*14}' height='4' rx='2' fill='#c9c3b6'/>`).join("")}<rect x='12' y='128' width='40' height='18' rx='3' fill='${c2}' opacity='.5'/></svg>`);

const ico = (n) => iconSpan(n);
const places = el("div", { class: "x" });
const placesList = document.getElementById("homePlacesList");
const topPlaces = [["clock", "Recent", ""], ["board", "Boards", ""], ["cloud", "Other Drive files", "2"]];
for (const [i, t, c] of topPlaces) placesList.append(el("button", { class: "homePlace", type: "button" }, ico(i), el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: t })), c ? el("span", { class: "homePlaceCount", text: c }) : null));
placesList.append(el("div", { class: "homePlacesHeading", text: "Folders" }));
const roots = [["Organized", "3433", 160, true], ["Course Materials", "533", 205], ["Projects", "1243", 140], ["Projects", "936", 140]];
for (const [n, c, h, cur] of roots) placesList.append(el("button", { class: `homePlace${cur ? " current" : ""}`, type: "button", style: `--tint-h:${h}` }, el("span", { class: "homeTintDot" }), el("span", { class: "homePlaceText" }, el("span", { class: "homePlaceLabel", text: n })), el("span", { class: "homePlaceCount", text: c })));

// path row
const crumb = (name, cur, h) => el("span", { class: `homeCrumb${cur ? " current" : ""}`, style: `--tint-h:${h}` }, el("button", { class: "homeCrumbName", type: "button", text: name }), el("button", { class: "homeCrumbMenu", type: "button", html: icons.chevDown }));
const bar = document.getElementById("homePathBar");
bar.append(crumb("Organized", false, 160), el("span", { class: "homeCrumbSep", text: "›" }), crumb("Documents", true, 150));
document.getElementById("homePathRow").classList.remove("hidden");
document.getElementById("homeViewTools").classList.remove("hidden");

const tool = (on, cls, ...kids) => el("button", { type: "button", class: `homeTool ${cls || ""}${on ? " on" : ""}`, "aria-pressed": on ? "true" : "false" }, ...kids);
let sort = "time", deep = params.get("deep") === "1", kind = "all", mode = view;
const tools = document.getElementById("homeViewTools");
function renderTools() {
  const sortLabel = sort === "time" ? "Recent" : "A–Z";
  const sortBtn = el("button", { type: "button", class: "homeTool homeSortBtn", title: "Sort and scope" }, el("span", { text: sortLabel }), el("span", { html: icons.chevDown }));
  sortBtn.onclick = () => showMenu(sortBtn, [
    { heading: true, label: "Sort by" },
    { label: "Recent", active: sort === "time", onClick: () => { sort = "time"; renderTools(); } },
    { label: "Name (A–Z)", active: sort === "az", onClick: () => { sort = "az"; renderTools(); } },
    { divider: true },
    { label: "Include everything below", icon: "layers", active: deep, onClick: () => { deep = !deep; renderTools(); } },
  ]);
  const kindBtn = (k, t) => { const b = tool(kind === k, "text"); b.textContent = t; b.onclick = () => { kind = k; renderTools(); }; return b; };
  const viewBtn = (m, icon, label) => { const b = tool(mode === m, "", iconSpan(icon)); b.title = label; b.onclick = () => { mode = m; renderTools(); }; return b; };
  tools.replaceChildren(
    ...(deep ? [el("button", { type: "button", class: "homeTool homeDeepChip", title: "Showing everything below this folder", onclick: () => { deep = false; renderTools(); } }, el("span", { text: "Everything below" }), el("span", { class: "x", text: "×" }))] : []),
    el("span", { class: "homeSeg homeKindSeg", role: "group" }, kindBtn("all", "All"), kindBtn("pdf", "PDFs"), kindBtn("md", "Notes"), kindBtn("other", "Other")),
    el("span", { class: "homeToolsDiv" }),
    el("span", { class: "homeSeg" }, viewBtn("grid", "grid", "Grid"), viewBtn("list", "list", "List")),
    sortBtn,
  );
}
renderTools();
window.__render = () => {};

const content = document.getElementById("homeContent");
const head = (t, extra) => el("div", { class: "homeSectionHead" }, el("span", { text: t }), extra ? el("span", { class: "homeSectionExtra", text: extra }) : null);
const stagger = (root) => root.querySelectorAll(".homeJumpRow > *, .homeFolders > *, .homeList > *, .homeGrid > *").forEach((n, i) => n.style.setProperty("--i", Math.min(i, 14)));

const jumps = [
  jumpChip({ label: "2024 Mini Medical School", sub: "Documents · 10/5/2026", thumbUrl: page("#7a8fb8", "#d77"), progress: 0.62, dataset: {} }),
  jumpChip({ label: "Cornell", sub: "3 opened this week", icon: "folder", tintName: "Cornell", className: "folder" }),
  jumpChip({ label: "MICRO/IMMUNO — HANDOFF", sub: "Documents · 8/24/2026", icon: "note" }),
];
content.append(
  el("section", { class: "homeJumpSection" }, head("Jump back in"), el("div", { class: "homeJumpRow" }, jumps)),
  el("section", {}, head("Folders", "2"), el("div", { class: "homeFolders" },
    folderTile({ rel: "Cornell", name: "Cornell", pdfCount: 1, mdCount: 2 }, { label: "Cornell" }),
    folderTile({ rel: "Waves", name: "WavesAudio.MaxxAu…", pdfCount: 0, mdCount: 1 }, { label: "WavesAudio.MaxxAu…" }),
  )),
);
const files = [
  { name: "2024 Mini Medical School.pdf", rel: "a.pdf", mtime: Date.parse("2026-10-04"), size: 266240 },
  { name: "MICRO/IMMUNO — HANDOFF DOCUMENT.md", rel: "b.md", mtime: Date.parse("2026-08-24"), size: 23552 },
  { name: "upload.txt", rel: "c.txt", mtime: Date.parse("2026-07-16"), size: 14336 },
  { name: "complete_pdf_text.txt", rel: "d.txt", mtime: Date.parse("2025-11-26"), size: 1024 },
  { name: "Anatomy lab photos.zip", rel: "e.zip", mtime: Date.parse("2026-06-02"), size: 48234496 },
  { name: "Cardiac cycle diagram.png", rel: "f.png", mtime: Date.parse("2026-05-11"), size: 912384 },
  { name: "SDOY resume draft.docx", rel: "g.docx", mtime: Date.parse("2026-10-30"), size: 53248 },
];
const list = el("div", { class: mode === "grid" ? "homeGrid" : "homeList" });
for (const f of files) list.append(mode === "grid"
  ? fileCard(f, { thumbKey: f.rel, thumb: f.name.endsWith(".pdf") ? { url: page("#7a8fb8", "#d77"), pages: 1 } : null, selected: false, showFolder: false })
  : fileRow(f, { thumbKey: f.rel, thumb: f.name.endsWith(".pdf") ? { url: page("#7a8fb8", "#d77"), pages: 1 } : null, selected: f.rel === "a.pdf", showFolder: false }));
content.append(el("div", { class: "homeGroup" }, el("div", { class: "homeGroupHead", text: "Earlier" }), list));
stagger(content);

// preview + status
if (params.get("sel")) document.getElementById("homeBrowser").classList.add("hasPreview");
document.getElementById("homeSubtitle").textContent = "2 PDFs · 6 notes · 3 other · 2 folders";
const studyBtn = el("button", { type: "button", class: "homeAskToggle homeStudyBtn", text: "Study" });
studyBtn.onclick = () => showMenu(studyBtn, [{ label: "Make questions from files…", icon: "sparkle" }, { label: "Study from notes…", icon: "sparkle" }]);
const mock = document.getElementById("mockIcons"); mock.style.display = "contents";
const connBtn = el("button", { type: "button", id: "driveLibraryConnectBtn", class: "icon-btn homeSyncBtn connected", title: "Connections", html: icons.link });
connBtn.onclick = () => showMenu(connBtn, [
  { label: "Account & Drive sync…", icon: "cloud", hint: "On" },
  { label: "Device sync (tablet)…", icon: "external" },
  { label: "AI Access (connect Claude, ChatGPT…)", icon: "sparkle" },
  { divider: true },
  { label: "Import a note bundle (zip)…", icon: "bundle" },
  { label: "Import an extracted bundle folder…", icon: "bundle" },
]);
mock.append(studyBtn, connBtn);
document.getElementById("homeNewBtn").onclick = (ev) => showMenu(ev.currentTarget, [{ label: "New blank note", icon: "doc" }, { label: "New plan", icon: "doc" }, { label: "New from template…", icon: "doc" }]);
document.getElementById("homePreview").append(
  el("div", { class: "homePreviewThumb homeThumb loaded" }, el("img", { src: page("#7a8fb8", "#d77"), alt: "" })), el("div", { class: "homePreviewTitle", text: "2024 Mini Medical School" }), el("div", { class: "homePreviewMeta", text: "Documents" }), el("dl", { class: "homePreviewFacts" }, el("dt", { text: "Pages" }), el("dd", { text: "1" }), el("dt", { text: "Modified" }), el("dd", { text: "10/4/2026" }), el("dt", { text: "Size" }), el("dd", { text: "260 KB" })), el("div", { class: "homePreviewActions" }, el("button", { class: "primary", type: "button", text: "Open" }), el("button", { type: "button", text: "Quick Look" }), el("button", { type: "button", text: "Show in Explorer" })),
);
document.getElementById("homeStatus").textContent = "535 PDFs · 2898 notes in Organized · updated 3m ago · reading text paused";
document.getElementById("homeTitle").textContent = "Organized";
