import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanReading, importRefusal, isoDay, missingForAdd, nameFromFile, productGuide, rosterText, type RosterClient } from "./contract-import-rules";

const acme: RosterClient = { id: "11111111-1111-4111-8111-111111111111", name: "Acme Realty", category: "current", person: "Jane Doe", emails: ["jane@acme.com"], organization: "Acme Realty", domain: "acme.com", lines: ["CoRecruit"] };
const bhhs: RosterClient = { id: "22222222-2222-4222-8222-222222222222", name: "BHHS Carolina", category: "past", person: null, emails: [], organization: "BHHS Carolina Premier\nProperties <x>", domain: null, lines: [] };

describe("rosterText", () => {
  it("lists each client on one line under a short ref", () => {
    const { text, refs } = rosterText([acme, bhhs]);
    assert.equal(refs.get("c1"), acme.id);
    assert.equal(refs.get("c2"), bhhs.id);
    const lines = text.split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /^c1: Acme Realty \(current\) · contact Jane Doe <jane@acme\.com> · domain acme\.com · on CoRecruit$/);
  });

  it("keeps names on their line and out of the markup", () => {
    const { text } = rosterText([bhhs]);
    assert.equal(text.split("\n").length, 1);
    assert.ok(!text.includes("<x>"));
  });
});

describe("cleanReading", () => {
  const { refs } = rosterText([acme, bhhs]);

  it("keeps a client only when its ref is on the roster", () => {
    assert.equal(cleanReading({ clientRef: "C1", confidence: "high" }, refs, "a.pdf", "2026-12-15").clientId, acme.id);
    const made = cleanReading({ clientRef: "c99", confidence: "high" }, refs, "a.pdf", "2026-12-15");
    assert.equal(made.clientId, null);
    assert.equal(made.confidence, "low");
  });

  it("keeps product lines that are ours and real dates in order", () => {
    const s = cleanReading({ clientRef: "c1", confidence: "medium", productLine: "corecruit", signedOn: "2025-02-30", startsOn: "2025-03-01", endsOn: "2025-02-01" }, refs, "a.pdf", "2026-12-15");
    assert.equal(s.productLine, "CoRecruit");
    assert.equal(s.signedOn, null);
    assert.equal(s.startsOn, "2025-03-01");
    assert.equal(s.endsOn, null);
    assert.equal(cleanReading({ productLine: "Gym membership" }, refs, "a.pdf", "2026-12-15").productLine, null);
  });

  it("marks a contract that has ended inactive", () => {
    assert.equal(cleanReading({ endsOn: "2025-06-30" }, refs, "a.pdf", "2026-12-15").active, false);
    assert.equal(cleanReading({ endsOn: "2027-06-30" }, refs, "a.pdf", "2026-12-15").active, true);
    assert.equal(cleanReading({}, refs, "a.pdf", "2026-12-15").active, true);
  });

  it("names it from the file when the model gives no name, and strips markup", () => {
    assert.equal(cleanReading({}, refs, "CoRecruit_Group_Coaching-Acme.pdf", "2026-12-15").name, "CoRecruit Group Coaching-Acme");
    assert.equal(cleanReading({ name: "<b>TalentScout</b> agreement" }, refs, "a.pdf", "2026-12-15").name, "bTalentScout/b agreement");
    assert.equal(cleanReading(null, refs, "a.pdf", "2026-12-15").notes, null);
  });
});

describe("isoDay", () => {
  it("accepts real days only", () => {
    assert.equal(isoDay("2024-02-29"), "2024-02-29");
    assert.equal(isoDay("2023-02-29"), null);
    assert.equal(isoDay("03/04/2024"), null);
    assert.equal(isoDay(20240101), null);
  });
});

describe("productGuide", () => {
  it("groups the products under their lines", () => {
    const g = productGuide(["CoRecruit Group Coaching Program", "Recruit365", "Virtual Recruiting Assistant - Starter", "Office Rental"]);
    assert.match(g, /- CoRecruit: CoRecruit Group Coaching Program; Recruit365/);
    assert.match(g, /- VRA: Virtual Recruiting Assistant - Starter/);
    assert.ok(!g.includes("Office Rental"));
  });
});

describe("importRefusal and missingForAdd", () => {
  it("takes documents and pictures, and says what to do with old Word files", () => {
    assert.equal(importRefusal("Agreement.PDF"), null);
    assert.equal(importRefusal("scan.jpeg"), null);
    assert.match(importRefusal("old.doc")!, /Save it as \.docx or PDF/);
    assert.match(importRefusal("sheet.xlsx")!, /can't be read/);
  });

  it("says what's missing before a contract can be added", () => {
    assert.equal(missingForAdd({ clientId: null, productLine: "CoRecruit", name: "x" }), "Pick the client this contract is with.");
    assert.equal(missingForAdd({ clientId: "c", productLine: null, name: "x" }), "Pick the product line.");
    assert.equal(missingForAdd({ clientId: "c", productLine: "VRA", name: " " }), "Enter a name for the contract.");
    assert.equal(missingForAdd({ clientId: "c", productLine: "VRA", name: "x" }), null);
    assert.equal(nameFromFile(".pdf"), "Contract");
  });
});
