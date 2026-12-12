import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeHtml } from "@/lib/safe-html";
import { customValueText, fillMergeTags, fillMergeTagsHtml, findMergeTags, isMergeTag, mergeFieldLabel, mergeTagText, mergeValue, mergeValues } from "./merge-tags";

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
  it("reads one field's own value, before any fallback, for the composer's chips", () => {
    assert.equal(mergeValue(values, "first_name"), "Ana");
    assert.equal(mergeValue(values, "custom.tiers"), "Gold, Plus");
    assert.equal(mergeValue(mergeValues({ firstName: "  " }), "first_name"), null);
    assert.equal(mergeValue(values, "custom.empty"), null);
    assert.equal(mergeValue(values, "custom.__proto__"), null);
    assert.equal(mergeValue(values, "nope"), null);
  });
  it("never lets a value become a tag, so filling twice (in the browser, then when sent) adds nothing the author didn't choose", () => {
    const evil = mergeValues({ firstName: "{{custom.secret}}", organizationName: "{{ email }}", custom: { secret: "Internal note", region: "{{custom.secret|x}}" } });
    const once = fillMergeTags("Hi {{first_name}} at {{company}} in {{custom.region}}", evil);
    assert.deepEqual(findMergeTags(once), []);
    const twice = fillMergeTags(once, evil);
    assert.equal(twice, once);
    assert.ok(!twice.includes("Internal note"));
    // Reads the same, with the zero-width space hidden between the braces.
    assert.equal(once.replace(/\u200B/g, ""), "Hi {{custom.secret}} at {{ email }} in {{custom.secret|x}}");
    // Nor two values side by side, or a value against the author's own braces.
    const split = mergeValues({ firstName: "Ann{", lastName: "{custom.secret}}", organizationName: "custom.secret}", custom: { secret: "Internal note" } });
    for (const t of ["{{first_name}}{{last_name}}", "{{{{company}}}"]) {
      const filled = fillMergeTags(t, split);
      assert.deepEqual(findMergeTags(filled), [], t);
      assert.ok(!fillMergeTags(filled, split).includes("Internal note"), t);
    }
    const html = fillMergeTagsHtml(sanitizeHtml(fillMergeTagsHtml('<p>Hi <span data-merge-tag="first_name">{{first_name}}</span></p>', evil)), evil);
    assert.ok(!html.includes("Internal note"));
    assert.deepEqual(findMergeTags(html), []);
  });
  it("names fields the way teammates read them", () => {
    const custom = [{ key: "region", label: "Sales region" }];
    assert.equal(mergeFieldLabel("first_name", custom), "First name");
    assert.equal(mergeFieldLabel("custom.region", custom), "Sales region");
    assert.equal(mergeFieldLabel("custom.old_field", custom), "old field");
    assert.equal(mergeFieldLabel("constructor", custom), "constructor");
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
