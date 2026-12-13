import { createKit } from "./kit.js";
import * as wa from "./wa.js";
import * as sheets from "./code/google-sheets.js";
import { handle } from "./code/flow.js";

const cfg = await (await fetch("./code/config.json")).json();
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Key-value store (the server keeps this in a JSON file or Redis).
const mem = new Map();
const store = { get: (k) => mem.get(k), set: (k, v) => mem.set(k, v), del: (k) => mem.delete(k) };

// Each new lead gets a new sample (555) number, so every lead is its own chat.
let seq = 148;
const customer = { wa_id: "1555010" + String(seq).padStart(4, "0"), name: "Lead" };

const kit = createKit({
  customer,
  onMessage: async (m) => {
    const r = await handle(cfg, store, m);
    if (r?.tier) showScore(store.get("lead:" + m.from));
  }
});

// ---- Sheet
const HEAD = ["Time", "Name", "WhatsApp", "ZIP", "Bill $/mo", "Owns home", "Timeline", "Score", "Status"];
function renderSheet() {
  const body = sheets.rows.map((r, i) => `<tr><td class="n">${i + 2}</td>${r.map((c, j) => `<td>${j === 8 ? `<span class="pill ${esc(c)}">${esc(c)}</span>` : esc(c)}</td>`).join("")}</tr>`).join("");
  $("#sheet").innerHTML = `<tr><th></th>${HEAD.map((h) => `<th>${h}</th>`).join("")}</tr><tr><td class="n">1</td>${HEAD.map((h) => `<td><b>${h}</b></td>`).join("")}</tr>${body}`;
}
renderSheet();
sheets.onAppend((req) => {
  kit.logStep("data", "Google Sheets API: append one row", req);
  renderSheet();
  showPane("p-sheet");
});

// ---- Owner alerts (template to the owner's number, not to the lead)
wa.onSend((p) => {
  if (p.type !== "template" || p.to === customer.wa_id) return;
  const params = p.template.components[0].parameters.map((x) => x.text);
  const text = cfg.alertTemplate.text.replace(/\{\{(\d+)\}\}/g, (_, i) => params[i - 1] ?? "");
  if (!document.querySelector("#alerts .alert")) $("#alerts").innerHTML = "";
  $("#alerts").insertAdjacentHTML("afterbegin", `<div class="alert"><div class="tpl">WhatsApp template "${esc(p.template.name)}" to the owner (${esc(cfg.ownerName)})</div>${esc(text)}</div>`);
  setTimeout(() => showPane("p-alert"), 900);
});

// ---- Score breakdown, from the same scoring rules in config.json
function showScore(st) {
  const a = st.answers;
  const lines = cfg.scoring.map((r) => {
    const v = a[r.key];
    const hit = (r.equals !== undefined && v === r.equals) || (r.in && r.in.includes(v)) || (r.gte !== undefined && typeof v === "number" && v >= r.gte && (r.lt === undefined || v < r.lt));
    const rule = r.equals !== undefined ? `${r.key} = ${r.equals}` : r.in ? `${r.key} in ${r.in.join(", ")}` : `${r.key} ${r.gte}${r.lt ? " to " + (r.lt - 1) : "+"}`;
    return `<tr><td>${esc(rule)}</td><td class="p">${hit ? "+" + r.points : "0"}</td></tr>`;
  }).join("");
  $("#score").innerHTML = `<h2>Score for ${esc(a.name)}: ${st.score} <span class="pill ${st.tier}">${st.tier}</span></h2><table>${lines}</table><p class="note">Hot = ${cfg.tiers.hot}+, Warm = ${cfg.tiers.warm}+. Rules live in config.json.</p>`;
}

// ---- Tabs
function showPane(id) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.pane === id));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.id === id));
}
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showPane(b.dataset.pane)));

// ---- Try buttons
function newLead() {
  seq += 1;
  customer.wa_id = "1555010" + String(seq).padStart(4, "0");
  $("#chat").innerHTML = "";
  $("#score").innerHTML = "";
}
let running = false;
async function play(steps) {
  if (running) return;
  running = true;
  document.querySelectorAll(".try button").forEach((b) => (b.disabled = true));
  newLead();
  try { await kit.script(steps); } finally {
    running = false;
    document.querySelectorAll(".try button").forEach((b) => (b.disabled = false));
  }
}
const lead = (name, zip, bill, own, when) => [{ text: "Hi, saw your ad. How much for solar?" }, { text: name }, { text: zip }, { text: bill }, { tap: own }, { tap: when }];
$("#t-hot").onclick = () => play(lead("Jason", "78731", "180", "Yes, I own it", "As soon as possible"));
$("#t-warm").onclick = () => play(lead("Dana", "78704", "70", "Yes, I own it", "Within 6 months"));
$("#t-cold").onclick = () => play(lead("Maria", "78745", "60", "No, I rent", "Just looking"));
$("#t-zip").onclick = () => play([{ text: "Hi! Is solar worth it?" }, { text: "Alex" }, { text: "7873" }]);
$("#t-forged").onclick = () => { showPane("p-log"); kit.forged(); };
$("#t-new").onclick = () => { newLead(); kit.bubble("them", "<i>New lead. Say hi to start.</i>"); $("#msg").focus(); };

kit.bubble("them", "<i>Say hi to start, or play a ready lead on the left.</i>");
