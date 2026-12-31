/** js/core/chartDraw.js: reading charts, scales, and refusing what it can't draw. Run: node tests/chart-draw-tests.mjs */
import { DOMParser } from "@xmldom/xmldom";
import { createNodeHarness } from "./node-harness.mjs";
import { chartSvg, domReader, layoutChart, readChart, showNumber } from "../js/core/chartDraw.js";
const { test, finish, assert, assertEq } = createNodeHarness("chart-draw");
const list = (tag, v, kind = "num") => `<${tag}><${kind}Ref><f>S!$A$1:$A$${v.length}</f><${kind}Cache><ptCount val="${v.length}"/>${v.map((x, i) => (x === null ? "" : `<pt idx="${i}"><v>${x}</v></pt>`)).join("")}</${kind}Cache></${kind}Ref></${tag}>`;
const ser = (i, name, cats, vals) => `<ser><idx val="${i}"/><order val="${i}"/><tx><strRef><f>S!$B$${i + 1}</f><strCache><ptCount val="1"/><pt idx="0"><v>${name}</v></pt></strCache></strRef></tx>${list("cat", cats, "str")}${list("val", vals)}</ser>`;
const axes = `<catAx><axId val="1"/><scaling/></catAx><valAx><axId val="2"/><scaling/><majorGridlines/></valAx>`;
const read = (plot, opts) => readChart(new DOMParser().parseFromString(`<chartSpace xmlns="c"><chart><plotArea>${plot}${axes}</plotArea><legend><legendPos val="r"/></legend></chart></chartSpace>`, "text/xml").documentElement, domReader, opts);
const bars = (extra, ...s) => `<barChart><barDir val="col"/>${extra}${s.join("")}<axId val="1"/><axId val="2"/></barChart>`;
const draw = (m, w = 400, h = 240) => layoutChart(m, w, h);

await test("bars start at zero and are in proportion", () => {
  const { shapes } = draw(read(bars("", ser(0, "A", ["x", "y"], [10, 20])))), b = shapes.filter((s) => s.closed && s.points.length === 4).slice(1).map((s) => Math.abs(s.points[2][1] - s.points[0][1]));
  assertEq(b.length, 2); assert(Math.abs(b[1] / b[0] - 2) < 0.01, `ratio ${b[1] / b[0]}`);
});
await test("a missing value is a gap, not a zero", () => { const m = read(`<lineChart>${ser(0, "A", ["a", "b", "c", "d", "e"], [1, 2, null, 4, 5])}<axId val="1"/><axId val="2"/></lineChart>`); assertEq(draw(m).shapes.filter((s) => s.stroke === m.groups[0].series[0].color).length, 3, "two pieces of line and the key"); });
await test("live values win over the stored ones", () => assertEq(read(bars("", ser(0, "A", ["x"], [1])), { values: (f) => (f === "S!$A$1:$A$1" ? [7] : null) }).groups[0].series[0].vals[0], 7));
await test("kinds it doesn't know are refused", () => { assertEq(read(`<stockChart>${ser(0, "A", ["x"], [1])}<axId val="1"/><axId val="2"/></stockChart>`), null); assertEq(read(`<surfaceChart>${ser(0, "A", ["x"], [1])}</surfaceChart>`), null); });
await test("nothing to draw is refused, odd sizes and all-zero data don't break it", () => { assertEq(read(bars("", ser(0, "A", ["x"], [null]))), null); for (const v of [[0, 0], [-5, -9], [1e15, 3], [0.00001, 0.00002]]) for (const [w, h] of [[400, 240], [30, 20], [2000, 60]]) for (const s of draw(read(bars("", ser(0, "A", ["x", "y"], v))), w, h).shapes) assert(s.points.flat().every(Number.isFinite), `${v} ${w}`); });
await test("words from the file can't become markup", () => { const m = read(bars("", ser(0, "&lt;img onerror=1&gt;", ["&lt;b&gt;", "y"], [1, 2]))); assert(!/<(img|b)\b/.test(chartSvg(draw(m), 400, 240, { label: '"><script>' }))); assert(!/<script/.test(chartSvg(draw(m), 400, 240, { label: '"><script>' }))); });
await test("numbers read the way the file formats them", () => { assertEq(showNumber(0.256, "0%"), "26%"); assertEq(showNumber(1234.5, "$#,##0.00"), "$1,234.50"); assertEq(showNumber(-3, "0"), "-3"); assertEq(showNumber(0.1 + 0.2, "General"), "0.3"); });
finish();
