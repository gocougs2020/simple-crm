import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeHtml } from "@/lib/safe-html";
import { customValueText, fillMergeTags, fillMergeTagsHtml, findMergeTags, isMergeTag, mergeTagText, mergeValues } from "./merge-tags";

const values = mergeValues(
  { firstName: "Ana", lastName: "Ruiz", email: "ana@x.test", title: "CEO", organizationName: "Globex", clientName: "Globex renewal", ownerName: "Pat Owner", custom: { region: "West", tiers: ["Gold", "Plus"], vip: true, empty: null } },
  { name: "Sam Lee" },
);

describe("merge tags", () => {
  it("fills person, client, owner and sender tags", () => {
    assert.equal(fillMergeTags("{{first_name}} {{full_name}} <{{email}}> {{job_title}} at {{company}}", values), "Ana Ana Ruiz <ana@x.test> CEO at Globex");
    assert.equal(fillMergeTags("{{client_name}} · {{owner_first_name}} · {{sender_first_name}}", values), "Globex renewal · Pat · Sam");
  });
  it("fills custom fields by key, as text", () => {
    assert.equal(fillMergeTags("{{custom.region}} / {{custom.tiers}} / {{custom.vip}}", values), "West / Gold, Plus / Yes");
  });
  it("uses the fallback, or the tag's default, when a value is missing", () => {
    const blank = mergeValues({});
    assert.equal(fillMergeTags("Hi {{first_name}}", blank), "Hi there");
    assert.equal(fillMergeTags("Hi {{first_name|friend}}", blank), "Hi friend");
    assert.equal(fillMergeTags("{{custom.empty|n/a}} {{custom.missing|none}}", values), "n/a none");
  });
  it("leaves unknown tags alone, so campaigns can fill {{unsubscribe_url}} later", () => {
    assert.equal(fillMergeTags("{{unsubscribe_url}} {{nope}}", values), "{{unsubscribe_url}} {{nope}}");
  });
  it("escapes values in HTML but not the author's fallback", () => {
    const html = fillMergeTagsHtml("<p>{{company}} {{first_name|<b>you</b>}}</p>", mergeValues({ organizationName: "A&B <Co>" }));
    assert.equal(html, "<p>A&amp;B &lt;Co&gt; <b>you</b></p>");
  });
  it("reads custom values the way an email should", () => {
    assert.equal(customValueText(false), "No");
    assert.equal(customValueText([]), null);
    assert.equal(customValueText(42), "42");
  });
  it("finds the tags that fill in, with their fallbacks, and leaves others alone", () => {
    assert.deepEqual(findMergeTags("Hi {{First_Name| there }}, {{nope}} {{custom.region}}"), [
      { start: 3, end: 25, tag: "first_name", fallback: "there" },
      { start: 36, end: 53, tag: "custom.region", fallback: null },
    ]);
    assert.equal(mergeTagText("first_name", "th{e}re|"), "{{first_name|there}}");
    assert.equal(mergeTagText("company", ""), "{{company}}");
  });
  it("fills field chips from the editor, custom fields included, after sanitizing", () => {
    const html = sanitizeHtml('<p>Hi <span data-merge-tag="first_name">{{first_name|friend}}</span> in <span data-merge-tag="custom.region" onclick="x()">{{custom.region}}</span></p>');
    assert.equal(html, '<p>Hi <span data-merge-tag="first_name">{{first_name|friend}}</span> in <span data-merge-tag="custom.region">{{custom.region}}</span></p>');
    assert.equal(fillMergeTagsHtml(html, values), "<p>Hi Ana in West</p>");
    assert.equal(fillMergeTagsHtml(html, mergeValues({})), "<p>Hi friend in </p>");
  });
  it("keeps chip markers only for fields that exist, never inherited names", () => {
    for (const name of ["__proto__", "constructor", "toString", "nope", "custom.", "custom.a-b", "custom.__proto__", "custom.constructor"]) assert.equal(isMergeTag(name), false, name);
    assert.equal(isMergeTag("first_name"), true);
    assert.equal(isMergeTag("custom.region_2"), true);
    assert.equal(sanitizeHtml('<p><span data-merge-tag="__proto__">x</span><span data-merge-tag="constructor">y</span><span data-merge-tag="First_Name">{{first_name}}</span></p>'), '<p><span>x</span><span>y</span><span data-merge-tag="first_name">{{first_name}}</span></p>');
    assert.deepEqual(findMergeTags("{{__proto__}} {{constructor|x}} {{custom.__proto__}}"), []);
    assert.equal(fillMergeTags("[{{custom.__proto__|none}}] [{{custom.toString}}]", values), "[none] []");
  });
});
