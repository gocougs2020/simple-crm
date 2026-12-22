import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwnTempPath, looksLikePdf, readingText, tempPathname } from "./read-file-rules";

const me = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";

test("a temporary upload is readable only by the teammate it belongs to", () => {
  const path = tempPathname(me, "Signed Contract.PDF", id);
  assert.equal(path, `agent-tmp/${me}/${id}.pdf`);
  assert.ok(isOwnTempPath(path, me));
  assert.ok(!isOwnTempPath(path, other));
});

test("no other path in the store passes as a temporary upload", () => {
  for (const p of [`files/${id}.pdf`, `agent-tmp/${me}/../${other}/${id}.pdf`, `agent-tmp/${me}/../../files/a.pdf`, `agent-tmp/${me}/${id}.html`, `agent-tmp/${me}/${id}.csv`, `agent-tmp/${me}/${id}`, `https://x.com/agent-tmp/${me}/${id}.pdf`, `agent-tmp/${me}/${id}.pdf?x=1`]) assert.ok(!isOwnTempPath(p, me), p);
});

test("the model's answer becomes the attachment's text", () => {
  assert.deepEqual(readingText("  Dana Reyes\ndana@acme.com "), { text: "Dana Reyes\ndana@acme.com", truncated: false });
  assert.deepEqual(readingText("Page one\n[cut short]"), { text: "Page one", truncated: true });
  assert.deepEqual(readingText("Page o", true), { text: "Page o", truncated: true });
  assert.equal(readingText("[nothing to read]"), null);
  assert.equal(readingText(" \n"), null);
});

test("a PDF is known by its first bytes, not its name", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  assert.ok(looksLikePdf(bytes("%PDF-1.7\n")));
  assert.ok(looksLikePdf(bytes("\n\n%PDF-1.4")));
  assert.ok(!looksLikePdf(bytes("PK\u0003\u0004")));
});
