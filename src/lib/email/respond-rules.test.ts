import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { quotedOriginal, respondRecipients, respondSubject, splitAddresses, type OriginalEmail } from "./respond-rules";

const inbound: OriginalEmail = {
  direction: "inbound",
  from: "Sam Lee <Sam@Acme.com>",
  to: ["me@ours.com", "pat@acme.com"],
  cc: ["Lee <lee@other.com>", "sam@acme.com"],
  subject: "Contract",
  html: "<p>Hello</p>",
  sentAt: new Date("2026-03-04T15:30:00Z"),
};

describe("respondSubject", () => {
  it("adds the prefix once", () => {
    assert.equal(respondSubject("Contract", "reply"), "Re: Contract");
    assert.equal(respondSubject("RE: Contract", "replyAll"), "RE: Contract");
    assert.equal(respondSubject("Contract", "forward"), "Fwd: Contract");
    assert.equal(respondSubject("FW: Contract", "forward"), "FW: Contract");
    assert.equal(respondSubject("Re: Contract", "forward"), "Fwd: Re: Contract");
  });
  it("names an email with no subject", () => {
    assert.equal(respondSubject(null, "reply"), "Re: (no subject)");
    assert.equal(respondSubject("  ", "forward"), "Fwd: (no subject)");
  });
});

describe("respondRecipients", () => {
  it("replies to the sender alone", () => {
    assert.deepEqual(respondRecipients(inbound, "reply", ["me@ours.com"]), { to: ["sam@acme.com"], cc: [] });
  });
  it("replies to all without the sender's own addresses or anyone twice", () => {
    assert.deepEqual(respondRecipients(inbound, "replyAll", ["Me <ME@ours.com>"]), { to: ["sam@acme.com"], cc: ["pat@acme.com", "lee@other.com"] });
  });
  it("answers the Reply-To address when the sender set one", () => {
    const listed = { ...inbound, replyTo: ["Help <help@acme.com>"] };
    assert.deepEqual(respondRecipients(listed, "reply", ["me@ours.com"]), { to: ["help@acme.com"], cc: [] });
    assert.deepEqual(respondRecipients(listed, "replyAll", ["me@ours.com"]), { to: ["help@acme.com"], cc: ["pat@acme.com", "lee@other.com", "sam@acme.com"] });
    assert.deepEqual(respondRecipients({ ...inbound, replyTo: [] }, "reply", ["me@ours.com"]), { to: ["sam@acme.com"], cc: [] });
  });
  it("follows up on sent mail to the people it went to", () => {
    const sent = { ...inbound, direction: "outbound" as const, from: "me@ours.com", to: ["sam@acme.com"], cc: ["pat@acme.com"] };
    assert.deepEqual(respondRecipients(sent, "reply", ["me@ours.com"]), { to: ["sam@acme.com"], cc: [] });
    assert.deepEqual(respondRecipients(sent, "replyAll", ["me@ours.com"]), { to: ["sam@acme.com"], cc: ["pat@acme.com"] });
  });
  it("starts a forward with nobody on it", () => {
    assert.deepEqual(respondRecipients(inbound, "forward", []), { to: [], cc: [] });
  });
  it("skips what isn't an address", () => {
    assert.deepEqual(respondRecipients({ ...inbound, from: null }, "reply", []), { to: [], cc: [] });
    assert.deepEqual(respondRecipients({ ...inbound, from: "Unknown sender" }, "reply", []), { to: [], cc: [] });
  });
});

describe("quotedOriginal", () => {
  it("indents the original under a reply", () => {
    const html = quotedOriginal(inbound, "reply", "UTC");
    assert.ok(html.includes("Sam Lee &lt;Sam@Acme.com&gt; wrote:"));
    assert.ok(html.includes("Mar 4, 2026"));
    assert.ok(html.includes("<blockquote><p>Hello</p></blockquote>"));
  });
  it("heads a forward with who, when and what", () => {
    const html = quotedOriginal(inbound, "forward", "UTC");
    assert.ok(html.includes("Forwarded message"));
    assert.ok(html.includes("From: Sam Lee &lt;Sam@Acme.com&gt;"));
    assert.ok(html.includes("Subject: Contract"));
    assert.ok(html.includes("To: me@ours.com, pat@acme.com"));
    assert.ok(html.includes("Cc: Lee &lt;lee@other.com&gt;, sam@acme.com"));
    assert.ok(html.endsWith("<p>Hello</p>"));
  });
  it("escapes a subject", () => {
    assert.ok(quotedOriginal({ ...inbound, subject: "<b>x</b>" }, "forward", "UTC").includes("Subject: &lt;b&gt;x&lt;/b&gt;"));
  });
});

describe("splitAddresses", () => {
  it("splits on commas, semicolons and spaces", () => {
    assert.deepEqual(splitAddresses("a@b.com, c@d.com;e@f.com  g@h.com"), ["a@b.com", "c@d.com", "e@f.com", "g@h.com"]);
    assert.deepEqual(splitAddresses("  "), []);
  });
});
