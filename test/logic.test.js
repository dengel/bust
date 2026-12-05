import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessage, money, describeBalance, isBust, twiml, bustMessage, historyReply, paidMessage, becameBust, loggedBy, undoneBy, consentKeyword, consentPrompt, DECLINED, KEYWORD_REPLIES, AMBIGUOUS, keywordReply } from "../src/logic.js";
import { computeSignature, isValidSignature } from "../src/twilio.js";

const people = { a: { name: "Daniel", phone: "+15550000001" }, b: { name: "Sam", phone: "+15550000002" } };

test("parses amounts and notes", () => {
  assert.deepEqual(parseMessage("42"), { type: "entry", cents: 4200, note: "" });
  assert.deepEqual(parseMessage("$42.5 dinner out"), { type: "entry", cents: 4250, note: "dinner out" });
  assert.deepEqual(parseMessage(" 12.34   gas  station "), { type: "entry", cents: 1234, note: "gas station" });
  assert.deepEqual(parseMessage(".99 gum"), { type: "entry", cents: 99, note: "gum" });
});

test("amount can come first or last", () => {
  assert.deepEqual(parseMessage("coffee 10"), { type: "entry", cents: 1000, note: "coffee" });
  assert.deepEqual(parseMessage("gas station $12.34"), { type: "entry", cents: 1234, note: "gas station" });
  assert.deepEqual(parseMessage("10 coffee"), { type: "entry", cents: 1000, note: "coffee" });
  assert.deepEqual(parseMessage("9 2 coffees"), { type: "entry", cents: 900, note: "2 coffees" });
  assert.equal(parseMessage("dinner 40 thai").type, "usage");
  assert.equal(parseMessage("coffee 10abc").type, "usage");
});

test("numbers at both ends are ambiguous", () => {
  assert.equal(parseMessage("2 coffees 9").type, "ambiguous");
  assert.equal(parseMessage("15 uber tip 3").type, "ambiguous");
  assert.ok(AMBIGUOUS.length <= 160);
});

test("command words never become entries", () => {
  for (const s of ["paid 40", "PAID $40", "undo 5", "bal 10", "40 paid"]) {
    assert.equal(parseMessage(s).type, s === "40 paid" ? "entry" : "usage", s);
  }
});

test("rejects bad amounts", () => {
  for (const s of ["", "0", "0.00", "-5", "42abc", "42.505", "abc", "1234567"]) {
    assert.equal(parseMessage(s).type, "usage", s);
  }
});

test("commands are case-insensitive", () => {
  assert.equal(parseMessage("PAID").type, "paid");
  assert.equal(parseMessage("Undo").type, "undo");
  assert.equal(parseMessage("bal").type, "balance");
  assert.equal(parseMessage("history").type, "history");
});

test("balance description and bust", () => {
  assert.equal(money(-12345), "$123.45");
  assert.equal(describeBalance(0, people), "You're even.");
  assert.equal(describeBalance(4000, people), "Sam owes Daniel $40.00.");
  assert.equal(describeBalance(-2500, people), "Daniel owes Sam $25.00.");
  assert.ok(isBust(10000, 10000) && isBust(-10000, 10000) && !isBust(9999, 10000));
  assert.equal(paidMessage(-2500, people), "Settled: Daniel paid Sam $25.00. Tally reset to $0.");
  assert.equal(bustMessage(11250, people), "BUST! Sam owes Daniel $112.50. Send it, then text PAID to reset.");
});

test("bust alerts fire on crossing or debtor flip only", () => {
  assert.ok(becameBust(9000, 10500, 10000));
  assert.ok(!becameBust(10500, 11000, 10000));
  assert.ok(becameBust(10500, -10500, 10000));
  assert.ok(!becameBust(10500, 9000, 10000));
});

test("other participant's notices name who acted", () => {
  assert.equal(loggedBy("Daniel", { cents: 4250, note: "dinner" }), "Daniel logged $42.50 (dinner).");
  assert.equal(loggedBy("Sam", { cents: 900, note: "" }), "Sam logged $9.00.");
  assert.equal(undoneBy("Sam", { amount_cents: -900, note: null }), "Sam undid $9.00.");
  assert.equal(undoneBy("Daniel", { amount_cents: 4250, note: "dinner" }), "Daniel undid $42.50 (dinner).");
});

test("history lists who paid what", () => {
  const rows = [{ sender: "+15550000001", amount_cents: 4200, note: "dinner" }, { sender: "+15550000002", amount_cents: -900, note: null }];
  assert.equal(historyReply(rows, people), "Daniel $42.00 dinner\nSam $9.00");
});

test("twiml escapes notes", () => {
  assert.equal(twiml("food & <drinks>"), '<?xml version="1.0" encoding="UTF-8"?><Response><Message>food &amp; &lt;drinks&gt;</Message></Response>');
  assert.equal(twiml(null), '<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

test("signature matches Twilio's documented example", async () => {
  // Example values from Twilio's webhook security docs / official helper-library tests.
  const token = "12345";
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };
  const sig = await computeSignature(token, url, params);
  assert.equal(sig, "0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  assert.ok(await isValidSignature(token, url, params, sig));
  assert.ok(!(await isValidSignature(token, url, { ...params, Digits: "9" }, sig)));
});

test("consent keywords", () => {
  assert.equal(consentKeyword(" Yes ", undefined), "yes");
  assert.equal(consentKeyword("START", undefined), "yes");
  assert.equal(consentKeyword("no", undefined), "no");
  assert.equal(consentKeyword("Stop", undefined), "stop");
  assert.equal(consentKeyword("info", undefined), "help");
  assert.equal(consentKeyword("anything", "STOP"), "stop");
  assert.equal(consentKeyword("42 yes", undefined), null);
  assert.equal(consentKeyword("paid", undefined), null);
});

test("consent texts fit one SMS segment", () => {
  for (const s of [consentPrompt("Christopher"), ...Object.values(KEYWORD_REPLIES)]) assert.ok(s.length <= 160 && /^[\x20-\x7e]*$/.test(s), s);
});

test("keyword replies: Worker covers what Twilio doesn't send", () => {
  // No OptOutType: Twilio didn't handle it, so the Worker always replies.
  for (const k of ["yes", "stop", "help", "no"]) assert.equal(keywordReply(k, undefined, null), KEYWORD_REPLIES[k]);
  // First-time or repeat YES/START: Twilio sends nothing, so the Worker replies.
  assert.equal(keywordReply("yes", "START", null), KEYWORD_REPLIES.yes);
  assert.equal(keywordReply("yes", "START", "yes"), KEYWORD_REPLIES.yes);
  // START after STOP: Twilio replies, Worker stays silent.
  assert.equal(keywordReply("yes", "START", "no"), null);
  // STOP and HELP are always answered by Twilio when it handled them.
  assert.equal(keywordReply("stop", "STOP", "yes"), null);
  assert.equal(keywordReply("help", "HELP", "yes"), null);
});
