import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanLink, cleanLinks, completedAtFor, mayDeleteItem, progressLabel } from "./rules";

describe("cleanLinks", () => {
  it("keeps web addresses, adds https when it's left off, and keeps each once", () => {
    assert.deepEqual(cleanLinks([{ url: "github.com/acme/app/pull/12", label: " PR " }, { url: "https://github.com/acme/app/pull/12" }, { url: "https://figma.com/file/x", label: "" }]), [
      { url: "https://github.com/acme/app/pull/12", label: null },
      { url: "https://figma.com/file/x", label: null },
    ]);
  });
  it("refuses anything that isn't a web address", () => {
    assert.throws(() => cleanLinks([{ url: "javascript:alert(1)" }]));
    assert.equal(cleanLink("mailto:sam@acme.com"), null);
    assert.equal(cleanLink("/projects"), null);
  });
});

describe("completedAtFor", () => {
  const now = new Date("2026-12-07T10:00:00Z");
  const earlier = new Date("2026-12-01T10:00:00Z");
  it("stamps an item when it reaches Done", () => assert.equal(completedAtFor("done", { status: "review", completedAt: null }, now), now));
  it("keeps the first stamp while it stays Done", () => assert.equal(completedAtFor("done", { status: "done", completedAt: earlier }, now), earlier));
  it("clears it when the item leaves Done", () => assert.equal(completedAtFor("in_progress", { status: "done", completedAt: earlier }, now), null));
});

describe("progressLabel", () => {
  it("says how far along a project is", () => {
    assert.equal(progressLabel(3, 8), "3 of 8 done");
    assert.equal(progressLabel(0, 0), "No items yet");
  });
});

describe("mayDeleteItem", () => {
  const sam = "11111111-1111-4111-8111-111111111111";
  const jo = "22222222-2222-4222-8222-222222222222";
  it("lets whoever added an item delete it, whatever their role", () => {
    assert.equal(mayDeleteItem({ id: sam, role: "member" }, { createdBy: sam }), true);
    assert.equal(mayDeleteItem({ id: sam, role: "admin" }, { createdBy: sam }), true);
  });
  it("lets an owner delete anyone's item", () => {
    assert.equal(mayDeleteItem({ id: sam, role: "owner" }, { createdBy: jo }), true);
    assert.equal(mayDeleteItem({ id: sam, role: "owner" }, { createdBy: null }), true);
  });
  it("refuses admins and members on a teammate's item, and keys with no teammate", () => {
    assert.equal(mayDeleteItem({ id: sam, role: "admin" }, { createdBy: jo }), false);
    assert.equal(mayDeleteItem({ id: sam, role: "member" }, { createdBy: jo }), false);
    assert.equal(mayDeleteItem({ id: null, role: null }, { createdBy: null }), false);
  });
});
