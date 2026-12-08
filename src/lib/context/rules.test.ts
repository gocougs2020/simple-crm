import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { entryInput, entryProblem, kindForUrl, linkSource, topicDigest, videoEmbed, type DigestEntry } from "./rules";

describe("videoEmbed", () => {
  it("plays YouTube without its cookies", () => {
    assert.equal(videoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    assert.equal(videoEmbed("https://youtu.be/dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    assert.equal(videoEmbed("https://youtube.com/shorts/dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  });
  it("plays Loom and Vimeo", () => {
    assert.equal(videoEmbed("https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184"), "https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184");
    assert.equal(videoEmbed("https://vimeo.com/76979871"), "https://player.vimeo.com/video/76979871");
  });
  it("leaves other sites, and odd addresses, as links", () => {
    assert.equal(videoEmbed("https://example.com/watch?v=dQw4w9WgXcQ"), null);
    assert.equal(videoEmbed("https://youtube.com/watch?v=<script>"), null);
    assert.equal(videoEmbed("javascript:alert(1)"), null);
    assert.equal(videoEmbed("not a url"), null);
  });
  it("picks the kind for a pasted address", () => {
    assert.equal(kindForUrl("https://youtu.be/dQw4w9WgXcQ"), "video");
    assert.equal(kindForUrl("https://github.com/acme/app"), "link");
  });
});

describe("linkSource", () => {
  it("names well-known tools, else the domain", () => {
    assert.equal(linkSource("https://notes.granola.ai/d/abc"), "Granola");
    assert.equal(linkSource("https://github.com/acme/app/pull/3"), "GitHub");
    assert.equal(linkSource("https://www.capacities-index.com/blog"), "capacities-index.com");
    assert.equal(linkSource(null), null);
  });
});

describe("entryInput", () => {
  it("makes addresses safe and refuses ones that aren't web addresses", () => {
    assert.equal(entryInput.parse({ topicId: "00000000-0000-4000-8000-000000000000", url: "github.com/acme" }).url, "https://github.com/acme");
    assert.throws(() => entryInput.parse({ topicId: "00000000-0000-4000-8000-000000000000", url: "javascript:alert(1)" }));
  });
});

describe("entryProblem", () => {
  it("asks a link or video for its address, and a transcript for its text", () => {
    assert.match(entryProblem({ kind: "link" })!, /link's web address/);
    assert.match(entryProblem({ kind: "video" })!, /video's web address/);
    assert.match(entryProblem({ kind: "transcript", transcript: " " })!, /Paste the transcript/);
    assert.equal(entryProblem({ kind: "transcript", transcript: "Sam: hi" }), null);
  });
  it("asks for something written, unless there are files", () => {
    assert.equal(entryProblem({ kind: "update", body: "" }), "Write something first.");
    assert.equal(entryProblem({ kind: "update", body: "" }, true), null);
    assert.equal(entryProblem({ kind: "update", title: "Shipped search" }), null);
  });
});

describe("topicDigest", () => {
  const entry = (day: string, title: string, extra: Partial<DigestEntry> = {}): DigestEntry => ({ kind: "update", title, text: `About ${title}.`, url: null, transcript: null, occurredAt: new Date(`${day}T12:00:00Z`), author: "Sam Lee", files: [], ...extra });
  it("reads oldest first, with the topic's description on top", () => {
    const md = topicDigest({ name: "Website", description: "The marketing site, in acme/site." }, [entry("2026-12-03", "Newer"), entry("2026-12-01", "Older", { url: "https://github.com/acme/site/pull/9", files: [{ name: "shot.png", description: "The new header" }] })]);
    assert.ok(md.startsWith("# Website\n\nThe marketing site, in acme/site."));
    assert.ok(md.indexOf("Older") < md.indexOf("Newer"));
    assert.match(md, /Link: https:\/\/github.com\/acme\/site\/pull\/9/);
    assert.match(md, /- shot.png: The new header/);
  });
  it("keeps the newest entries when it has to cut, and says so", () => {
    const entries = Array.from({ length: 50 }, (_, i) => entry(`2026-11-${String(i % 28 + 1).padStart(2, "0")}`, `Entry ${i}`, { text: "x".repeat(400), occurredAt: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000) }));
    const md = topicDigest({ name: "T", description: null }, entries, { max: 3000 });
    assert.ok(md.length <= 3200);
    assert.match(md, /Entry 49/);
    assert.doesNotMatch(md, /Entry 0\b/);
    assert.match(md, /older entries left out/);
  });
  it("cuts long transcripts and can leave them out", () => {
    const md = topicDigest({ name: "T", description: null }, [entry("2026-12-01", "Call", { kind: "transcript", transcript: "y".repeat(20_000) })]);
    assert.match(md, /cut at 12,000 characters/);
    assert.doesNotMatch(topicDigest({ name: "T", description: null }, [entry("2026-12-01", "Call", { kind: "transcript", transcript: "hello" })], { includeTranscripts: false }), /hello/);
  });
});
