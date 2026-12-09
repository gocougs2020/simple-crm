import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { archivedToast, DATE_FORMATS_KEPT, dateFormatsKept, dayKey, dueTone, formatDateTime, formatDay, formatFull, roundUpToQuarterHour, timeKey, zonedTime } from "./format";

describe("roundUpToQuarterHour", () => {
  it("moves a time up to the next quarter hour, when the crons run", () => {
    assert.equal(roundUpToQuarterHour(new Date("2026-11-16T09:07:30Z")).toISOString(), "2026-11-16T09:15:00.000Z");
    assert.equal(roundUpToQuarterHour(new Date("2026-11-16T09:46:00Z")).toISOString(), "2026-11-16T10:00:00.000Z");
  });
  it("leaves a time already on a quarter hour alone", () => {
    assert.equal(roundUpToQuarterHour(new Date("2026-11-16T09:30:00Z")).toISOString(), "2026-11-16T09:30:00.000Z");
  });
});

describe("archivedToast", () => {
  it("says what open work went with the archived records", () => {
    assert.equal(archivedToast("Client", 0), "Client archived");
    assert.equal(archivedToast("Client", 1), "Client archived, with 1 open task or meeting");
    assert.equal(archivedToast("3 people", 4), "3 people archived, with 4 open tasks and meetings");
  });
});

describe("Dates in a time zone", () => {
  const now = new Date("2026-10-30T18:00:00Z");
  const tz = "America/Denver";

  it("names the days around today, then the weekday, then the date", () => {
    assert.equal(formatDay("2026-10-30T20:00:00Z", tz, now), "Today");
    assert.equal(formatDay("2026-10-31T20:00:00Z", tz, now), "Tomorrow");
    assert.equal(formatDay("2026-10-29T20:00:00Z", tz, now), "Yesterday");
    assert.equal(formatDay("2026-11-02T20:00:00Z", tz, now), "Monday");
    assert.equal(formatDay("2026-10-14T20:00:00Z", tz, now), "Oct 14");
    assert.equal(formatDay("2025-10-14T20:00:00Z", tz, now), "Oct 14, 2025");
  });

  it("gives the same text from a reused formatter, and keeps time zones apart", () => {
    assert.equal(formatDateTime("2026-10-30T21:15:00Z", tz, now), "Today at 3:15 PM");
    assert.equal(formatDateTime("2026-10-30T21:15:00Z", tz, now), "Today at 3:15 PM");
    assert.equal(formatDateTime("2026-10-30T21:15:00Z", "America/New_York", now), "Today at 5:15 PM");
    assert.equal(dayKey("2026-10-31T05:30:00Z", tz), "2026-10-30");
    assert.equal(dayKey("2026-10-31T05:30:00Z", "UTC"), "2026-10-31");
    assert.equal(timeKey("2026-10-30T21:15:00Z", tz), "15:15");
    assert.match(formatFull("2026-10-30T21:15:00Z", tz), /^Friday, October 30, 2026 at 3:15/);
    assert.equal(zonedTime("2026-11-03", "09:30", tz).toISOString(), "2026-11-03T16:30:00.000Z");
  });

  it("judges a due date by the calendar day", () => {
    assert.equal(dueTone("2026-10-29T20:00:00Z", tz, now), "error");
    assert.equal(dueTone("2026-10-30T20:00:00Z", tz, now), "success");
    assert.equal(dueTone("2026-10-31T20:00:00Z", tz, now), "warning");
    assert.equal(dueTone("2026-11-05T20:00:00Z", tz, now), "neutral");
  });

  it("keeps a bounded number of formatters, however a zone is spelled", () => {
    // Every casing of a zone is valid and would otherwise be kept as its own entry.
    const name = "america/denver";
    for (let i = 0; i < DATE_FORMATS_KEPT * 3; i++) {
      const spelled = [...name].map((c, j) => ((i >> j) & 1 ? c.toUpperCase() : c)).join("");
      assert.equal(dayKey("2026-10-31T05:30:00Z", spelled), "2026-10-30");
    }
    assert.ok(dateFormatsKept() <= DATE_FORMATS_KEPT);
    assert.equal(formatDay("2026-10-30T20:00:00Z", tz, now), "Today");
  });
});
