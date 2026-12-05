// Pure logic: parsing, money formatting, reply text. No I/O, so it is unit-tested directly.

const AMOUNT_RE = /^\$?(\d{1,6}(?:\.\d{1,2})?|\.\d{1,2})$/;
const NOTE_MAX = 80;

// Avoid STOP/START/HELP/UNSUBSCRIBE etc.: carriers and Twilio intercept those.
const COMMANDS = {
  balance: "balance", bal: "balance",
  undo: "undo",
  history: "history", hist: "history",
  paid: "paid",
  commands: "usage", "?": "usage",
};

export const AMBIGUOUS = "Which number is the amount? Start with it and end with a word, e.g. \"9 2 coffees\".";

export const USAGE = "Text an amount you paid, e.g. \"42.50 dinner\". Commands: BALANCE, UNDO, HISTORY, PAID.";

// Twilio's default keyword lists. Twilio sends its own replies to these (configured under the
// Messaging Service's Opt-Out Management) and passes OptOutType = STOP | START | HELP to the webhook.
const OPT_KEYWORDS = {
  STOP: ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout", "revoke"],
  START: ["start", "yes", "unstop"],
  HELP: ["help", "info"],
};

// Returns "yes" | "no" | "stop" | "help" | null. NO isn't a Twilio keyword, so the bot replies to it itself.
export function consentKeyword(body, optOutType) {
  const text = (body || "").trim().toLowerCase();
  const type = optOutType || Object.keys(OPT_KEYWORDS).find((k) => OPT_KEYWORDS[k].includes(text));
  if (type === "START") return "yes";
  if (type === "STOP") return "stop";
  if (type === "HELP") return "help";
  return text === "no" ? "no" : null;
}

export function consentPrompt(otherName) {
  return `Buster: Reply YES to get shared expense tally texts with ${otherName}. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`;
}

export const DECLINED = "Buster: OK, you won't get Buster texts. Reply YES anytime to join.";

// What the Worker replies to a consent keyword. When Twilio handled the keyword (optOutType set) it sends
// its own STOP and HELP replies, but its START reply only goes to numbers on its opt-out list, i.e. ones
// whose stored status is 'no' (only STOP stores 'no'). A first-time YES/START gets no Twilio reply, so the
// Worker sends it. If Twilio does reply after all, the person gets the confirmation twice, not zero times.
export function keywordReply(keyword, optOutType, priorStatus) {
  if (!optOutType) return KEYWORD_REPLIES[keyword];
  if (keyword === "yes" && priorStatus !== "no") return KEYWORD_REPLIES.yes;
  return null;
}

// Keyword replies, word for word as registered with the 10DLC campaign and on docs/index.html.
// Sent by the Worker only when Twilio didn't handle the keyword itself (no OptOutType on the webhook).
export const KEYWORD_REPLIES = {
  yes: "Buster: You're opted in. Text an amount you paid, e.g. 42.50 dinner. Msg freq varies. Msg&data rates may apply. Reply HELP for help, STOP to opt out.",
  stop: "Buster: You're unsubscribed and will get no more messages. Reply START to resubscribe.",
  help: "Buster: Shared expense tally. Email multisite@gmail.com for help. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out.",
  no: DECLINED,
};

export function parseMessage(body) {
  const text = (body || "").trim();
  const cmd = COMMANDS[text.toLowerCase()];
  if (cmd) return { type: cmd };

  // The amount is the first or last word ("10 coffee" or "coffee 10"); the rest is the note.
  const words = text.split(/\s+/);
  if (COMMANDS[words[0].toLowerCase()]) return { type: "usage" }; // "paid 40" is not a $40 expense.
  const first = words[0].match(AMOUNT_RE);
  const last = words.length > 1 && words.at(-1).match(AMOUNT_RE);
  if (first && last) return { type: "ambiguous" };
  if (!first && !last) return { type: "usage" };
  const cents = toCents((first || last)[1]);
  if (cents <= 0) return { type: "usage" };
  const note = (first ? words.slice(1) : words.slice(0, -1)).join(" ").slice(0, NOTE_MAX);
  return { type: "entry", cents, note };
}

function toCents(s) {
  const [whole, frac = ""] = s.split(".");
  return Number(whole || "0") * 100 + Number(frac.padEnd(2, "0"));
}

export function money(cents) {
  return "$" + (Math.abs(cents) / 100).toFixed(2);
}

// people = { a: {name, phone}, b: {name, phone} }. Positive balance means b owes a.
export function describeBalance(balance, people) {
  if (balance === 0) return "You're even.";
  const [debtor, creditor] = balance > 0 ? [people.b, people.a] : [people.a, people.b];
  return `${debtor.name} owes ${creditor.name} ${money(balance)}.`;
}

export function isBust(balance, thresholdCents) {
  return Math.abs(balance) >= thresholdCents;
}

// True when this change should trigger a BUST alert: newly over the line, or the debtor flipped.
export function becameBust(before, after, thresholdCents) {
  return isBust(after, thresholdCents) && (!isBust(before, thresholdCents) || Math.sign(before) !== Math.sign(after));
}

function amountWithNote(cents, note) {
  return note ? `${money(cents)} (${note})` : money(cents);
}

export function logged({ cents, note }) {
  return `Logged ${amountWithNote(cents, note)}.`;
}

// What the other participant sees when someone logs an entry.
export function loggedBy(name, { cents, note }) {
  return `${name} logged ${amountWithNote(cents, note)}.`;
}

export function entryReply(entry, balance, people) {
  return `${logged(entry)} ${describeBalance(balance, people)}`;
}

export function bustMessage(balance, people) {
  return `BUST! ${describeBalance(balance, people)} Send it, then text PAID to reset.`;
}

export function stillBustSuffix() {
  return " Still busted: settle up and text PAID.";
}

export function paidMessage(balance, people) {
  const [debtor, creditor] = balance > 0 ? [people.b, people.a] : [people.a, people.b];
  return `Settled: ${debtor.name} paid ${creditor.name} ${money(balance)}. Tally reset to $0.`;
}

export function undoReply(entry) {
  return `Undid ${amountWithNote(entry.amount_cents, entry.note)}.`;
}

export function undoneBy(name, entry) {
  return `${name} undid ${amountWithNote(entry.amount_cents, entry.note)}.`;
}

export function historyReply(rows, people) {
  if (rows.length === 0) return "No entries since the last reset.";
  const byPhone = { [people.a.phone]: people.a.name, [people.b.phone]: people.b.name };
  return rows
    .map((r) => {
      const who = byPhone[r.sender] || "?";
      return `${who} ${money(r.amount_cents)}${r.note ? " " + r.note : ""}`;
    })
    .join("\n");
}

export function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}

export function twiml(message) {
  const body = message ? `<Message>${escapeXml(message)}</Message>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}
