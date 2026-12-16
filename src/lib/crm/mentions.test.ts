import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EVERYONE_MENTION_ID, findMentions, highlightMentionsHtml, matchMentions, mentionedTeammates, mentionOptions, mentionsEveryone } from "./mentions";

const team = [
  { id: "sam", name: "Sam Lee", active: true },
  { id: "ada", name: "Ada Lovelace", active: true },
  { id: "ada2", name: "Ada Byron", active: true },
  { id: "gone", name: "Kit Marlowe", active: false },
];

describe("mentioning teammates in notes", () => {
  it("finds a full name or a first name nobody shares", () => {
    assert.deepEqual(mentionedTeammates("Can you call them, @Sam?", team), ["sam"]);
    assert.deepEqual(mentionedTeammates("@sam lee and @Ada Lovelace: see above", team), ["sam", "ada"]);
  });

  it("needs the full name when a first name is shared", () => {
    assert.deepEqual(mentionedTeammates("@Ada please look", team), []);
    assert.deepEqual(mentionedTeammates("@Ada Byron please look", team), ["ada2"]);
  });

  it("ignores email addresses, longer words and teammates who left", () => {
    assert.deepEqual(mentionedTeammates("Write to info@sam.com or x@Sam", team), []);
    assert.deepEqual(mentionedTeammates("@Samantha and @Kit", team), []);
    assert.deepEqual(mentionedTeammates(null, team), []);
  });
});

describe("the @ picker", () => {
  const options = mentionOptions([...team, { id: "zed", name: "zoe Park", active: true }, { id: "me", name: "Bea Jones", active: true }], "me");

  it("lists active teammates other than the viewer, alphabetically", () => {
    assert.deepEqual(
      options.map((o) => o.id),
      ["ada2", "ada", "sam", "zed"],
    );
  });

  it("always inserts the full name", () => {
    assert.deepEqual(
      options.map((o) => o.insert),
      ["@Ada Byron", "@Ada Lovelace", "@Sam Lee", "@zoe Park"],
    );
  });

  it("finds where each mention starts and ends, the longest name first", () => {
    assert.deepEqual(findMentions("Hi @Sam Lee and @Ada, ask @sam or @Ada Byron", options), [
      { start: 3, end: 11, id: "sam" },
      { start: 26, end: 30, id: "sam" },
      { start: 34, end: 44, id: "ada2" },
    ]);
    assert.deepEqual(findMentions("mail sam@Sam.com", options), []);
  });

  it("matches the start of any word, everyone for a bare @", () => {
    assert.equal(matchMentions(options, "").length, 4);
    assert.deepEqual(
      matchMentions(options, "lo").map((o) => o.id),
      ["ada"],
    );
    assert.deepEqual(
      matchMentions(options, "ada b").map((o) => o.id),
      ["ada2"],
    );
  });
});

describe("mentioning everyone", () => {
  it("mentions every active teammate, as if each were named", () => {
    assert.deepEqual(mentionedTeammates("Heads up @everyone: new pricing", team), ["sam", "ada", "ada2"]);
    assert.deepEqual(mentionedTeammates("@Everyone, see above", team), ["sam", "ada", "ada2"]);
    assert.deepEqual(mentionedTeammates("@EVERYONE see above", team), ["sam", "ada", "ada2"]);
  });

  it("is its own word, not an email address or a longer name", () => {
    assert.equal(mentionsEveryone("write to team@everyone.com"), false);
    assert.equal(mentionsEveryone("@everyones"), false);
    assert.equal(mentionsEveryone("everyone, look"), false);
    assert.equal(mentionsEveryone("(@everyone)"), true);
  });

  it("doesn't mention a teammate whose first name starts it", () => {
    assert.deepEqual(mentionedTeammates("@Eve, @everyone else too", [{ id: "eve", name: "Eve Moss", active: true }, ...team]), ["eve", "sam", "ada", "ada2"]);
    assert.deepEqual(findMentions("@everyone", [{ id: "eve", aliases: ["Eve Moss", "Eve"] }]), []);
  });
});

describe("mentions in a saved note", () => {
  const people = [
    { id: "sam", aliases: ["Sam Lee", "Sam"] },
    { id: "ada", aliases: ["Ada Lovelace"] },
    { id: "agent", aliases: ["Agent"] },
    { id: EVERYONE_MENTION_ID, aliases: ["Everyone"] },
  ];

  it("shades teammates and the agent blue, and the reader yellow", () => {
    assert.equal(highlightMentionsHtml("<p>@Sam Lee and @Agent, see @Ada Lovelace</p>", people, "ada"), '<p><span class="mention">@Sam Lee</span> and <span class="mention">@Agent</span>, see <span class="mention mention-me">@Ada Lovelace</span></p>');
  });

  it("calls on everyone but the one who wrote it", () => {
    assert.equal(highlightMentionsHtml("<p>@Everyone look</p>", people, "ada", "sam"), '<p><span class="mention mention-me">@Everyone</span> look</p>');
    assert.equal(highlightMentionsHtml("<p>@Everyone look</p>", people, "sam", "sam"), '<p><span class="mention">@Everyone</span> look</p>');
  });

  it("keeps the text as it was, entities included", () => {
    assert.equal(highlightMentionsHtml("<p>A &amp; B: @Sam&nbsp;Lee &hellip;</p>", people, "x"), '<p>A &amp; B: <span class="mention">@Sam&nbsp;Lee</span> &hellip;</p>');
    assert.equal(highlightMentionsHtml("<p>&constructor; @Sam &toString;</p>", people, "x"), '<p>&constructor; <span class="mention">@Sam</span> &toString;</p>');
    assert.equal(highlightMentionsHtml("<p>&lt;b&gt;@Sam&lt;/b&gt;</p>", people, "x"), '<p>&lt;b&gt;<span class="mention">@Sam</span>&lt;/b&gt;</p>');
  });

  it("never turns text into markup, whatever HTML it's given", () => {
    const out = highlightMentionsHtml('<span title="x>@Sam onmouseover=alert(1) y=">hi</span><img src=x onerror=alert(1)>', people, "x");
    // The attribute is gone and what was in it is text: no tag but the spans, no event handler.
    assert.equal(out, '<span><span class="mention">@Sam</span> onmouseover=alert(1) y="&gt;hi</span>');
    assert.deepEqual(out.match(/<[a-z]+[^>]*>/g), ["<span>", '<span class="mention">']);
  });

  it("leaves links, code, email addresses and strangers alone", () => {
    const html = '<p><a href="https://x.com/@Sam" target="_blank" rel="noopener noreferrer nofollow">@Sam</a> <code>@Sam</code> info@sam.com @Samantha</p>';
    assert.equal(highlightMentionsHtml(html, people, "x"), html);
    assert.equal(highlightMentionsHtml("<p><strong>@Sam</strong></p>", people, "x"), '<p><strong><span class="mention">@Sam</span></strong></p>');
  });
});
