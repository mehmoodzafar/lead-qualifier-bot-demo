// Lead qualification flow. Pure logic: takes one incoming message + saved state,
// sends the next question, and when all answers are in: scores, saves to Sheets, alerts the owner.
// Everything business-specific lives in config.json (questions, scoring, wording).

import * as wa from "../wa.js";
import { appendRow } from "./google-sheets.js";

// "15125550148" -> "+1 512 555 0148" (kept as text in Sheets)
const prettyPhone = (d) => d.startsWith("1") && d.length === 11 ? `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : "+" + d;
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

export function parseAnswer(q, msg) {
  const raw = (msg.text || "").trim();
  if (q.type === "text") {
    if (!raw) return null;
    if (q.pattern && !new RegExp(q.pattern).test(raw)) return null;
    return q.key === "name" ? raw.split(/\s+/)[0].replace(/^./, (c) => c.toUpperCase()) : raw;
  }
  if (q.type === "number") {
    const m = raw.replace(/,/g, "").match(/\d+(\.\d+)?/);
    return m ? Math.round(Number(m[0])) : null;
  }
  // buttons / list: accept the tap, or a typed answer that matches an option
  const id = msg.buttonId || msg.listId;
  if (id && q.options.some((o) => o.id === id)) return id;
  const typed = raw.toLowerCase();
  const hit = q.options.find((o) => o.id === typed || o.title.toLowerCase() === typed || o.title.toLowerCase().startsWith(typed + " ") || (typed.length > 2 && o.title.toLowerCase().includes(typed)));
  if (hit) return hit.id;
  if (q.key === "owner" && /^(y|yes|yeah|yep)$/i.test(raw)) return "yes";
  if (q.key === "owner" && /^(n|no|nope)$/i.test(raw)) return "no";
  return null;
}

export function score(cfg, answers) {
  let pts = 0;
  for (const r of cfg.scoring) {
    const v = answers[r.key];
    if (r.equals !== undefined && v === r.equals) pts += r.points;
    else if (r.in && r.in.includes(v)) pts += r.points;
    else if (r.gte !== undefined && typeof v === "number" && v >= r.gte && (r.lt === undefined || v < r.lt)) pts += r.points;
  }
  const tier = pts >= cfg.tiers.hot ? "Hot" : pts >= cfg.tiers.warm ? "Warm" : "Cold";
  return { pts, tier };
}

async function ask(cfg, to, q, answers) {
  const body = fill(q.ask, answers);
  if (q.type === "buttons") return wa.sendButtons(to, body, q.options);
  if (q.type === "list") return wa.sendList(to, body, q.button || "Choose", q.options);
  return wa.sendText(to, body);
}

const label = (cfg, key, id) => cfg.questions.find((q) => q.key === key)?.options?.find((o) => o.id === id)?.title || id;

export async function handle(cfg, store, msg, now = Date.now()) {
  const key = "lead:" + msg.from;
  let st = store.get(key);

  if (/^restart$/i.test((msg.text || "").trim())) { store.del(key); st = undefined; }

  if (!st) {
    st = { step: 0, answers: {}, startedAt: now, phone: prettyPhone(msg.from) };
    store.set(key, st);
    return ask(cfg, msg.from, cfg.questions[0], st.answers);
  }
  if (st.done) return wa.sendText(msg.from, fill(cfg.doneReply, st.answers));

  const q = cfg.questions[st.step];
  const val = parseAnswer(q, msg);
  if (val === null) {
    await wa.sendText(msg.from, q.retry || "Sorry, I didn't get that.");
    if (q.type !== "text" && q.type !== "number") await ask(cfg, msg.from, q, st.answers);
    return;
  }
  st.answers[q.key] = val;
  st.step += 1;

  if (st.step < cfg.questions.length) {
    store.set(key, st);
    return ask(cfg, msg.from, cfg.questions[st.step], st.answers);
  }

  // All answers in
  const { pts, tier } = score(cfg, st.answers);
  st.done = true;
  st.score = pts;
  st.tier = tier;
  store.set(key, st);
  const a = st.answers;
  await wa.sendText(msg.from, fill(cfg.closing[tier], { ...a, owner: cfg.ownerName }));

  const when = new Date(now).toLocaleString("en-US", { timeZone: cfg.timeZone || "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const row = [when, a.name, st.phone, a.zip, a.bill, label(cfg, "owner", a.owner), label(cfg, "timeline", a.timeline), pts, tier];
  if (cfg.sheet.id) await appendRow(cfg.sheet.id, cfg.sheet.range, row);
  else (globalThis.localRows ||= []).push(row); // no sheet configured: keep rows in memory (tests)

  if (tier === "Hot") {
    // Business-initiated message to the owner: needs an approved utility template.
    await wa.sendTemplate(cfg.ownerPhone, cfg.alertTemplate.name, cfg.alertTemplate.lang, [a.name, pts, `ZIP ${a.zip}, bill $${a.bill}/mo, ${label(cfg, "timeline", a.timeline).toLowerCase()}`, st.phone]);
  }
  return { row, tier, pts };
}
