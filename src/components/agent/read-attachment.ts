import { attachmentKind, attachmentRefusal, extensionOf, fitText, isReadByModel, type Attachment } from "@/lib/agent/attachments";
import { DIRECT_BYTES_MAX, tempPathname } from "@/lib/agent/read-file-rules";

/**
 * Reads a file the teammate attached to a chat message into the text the
 * agent gets. PDFs and pictures go to the server, where a model reads them
 * once; every other file is read here in the browser and never uploaded.
 */

type ReadOptions = { userId: string; blob: boolean; signal: AbortSignal };

async function readOnServer(file: File, { userId, blob, signal }: ReadOptions) {
  let init: RequestInit;
  if (blob && file.size > DIRECT_BYTES_MAX) {
    const { upload } = await import("@vercel/blob/client");
    const pathname = tempPathname(userId, file.name, crypto.randomUUID());
    await upload(pathname, file, { access: "private", handleUploadUrl: "/api/files/upload", clientPayload: JSON.stringify({ size: file.size, type: file.type }), abortSignal: signal });
    init = { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, pathname }) };
  } else {
    const form = new FormData();
    form.set("file", file);
    init = { body: form };
  }
  const res = await fetch("/api/agent/read-file", { method: "POST", signal, ...init });
  const json = (await res.json().catch(() => ({}))) as { text?: string; truncated?: boolean; message?: string };
  // Vercel refuses a big request before our route sees it, which only happens without file storage connected.
  if (res.status === 413 && !json.message) throw new Error(`${file.name} is too big to read here. Attach one under 4 MB.`);
  if (!res.ok || !json.text) throw new Error(json.message || `${file.name} couldn't be read. Try again in a moment.`);
  return { text: json.text, truncated: !!json.truncated };
}

/** A file's text isn't text: binary data saved with a .csv or .txt name. */
const looksBinary = (text: string) => text.slice(0, 4000).includes("\u0000");

async function readTable(file: File) {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const { default: Papa } = await import("papaparse");
  const workbook = await readXlsxFile(file).catch(() => {
    throw new Error(`${file.name} couldn't be opened. Save it again as .xlsx, or export it as CSV.`);
  });
  const sheets = workbook
    .map((s) => ({ name: s.sheet, cells: s.data.map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c == null ? "" : String(c).trim()))).filter((r) => r.some(Boolean)) }))
    .filter((s) => s.cells.length);
  if (!sheets.length) throw new Error(`${file.name} has no data in it.`);
  const rows = sheets.reduce((n, s) => n + Math.max(0, s.cells.length - 1), 0);
  const text = sheets.map((s) => (sheets.length > 1 ? `# Sheet: ${s.name}\n` : "") + Papa.unparse(s.cells)).join("\n\n");
  return { text, rows };
}

export async function readAttachment(file: File, opts: ReadOptions): Promise<Attachment> {
  const refusal = attachmentRefusal(file);
  if (refusal) throw new Error(refusal);
  const kind = attachmentKind(file.name)!;
  if (isReadByModel(file.name)) {
    const { text, truncated } = await readOnServer(file, opts);
    return { name: file.name, kind, text, ...(truncated ? { truncated: true } : {}) };
  }
  const ext = extensionOf(file.name);
  let raw: string;
  let rows: number | undefined;
  if (ext === "xlsx") {
    ({ text: raw, rows } = await readTable(file));
  } else if (ext === "docx") {
    const { docxText } = await import("@/lib/agent/docx");
    raw = await docxText(await file.arrayBuffer()).catch(() => {
      throw new Error(`${file.name} couldn't be opened. Save it again as a Word Document (.docx).`);
    });
  } else {
    raw = await file.text();
    if (looksBinary(raw)) throw new Error(`${file.name} isn't a text file. Attach a CSV, Excel (.xlsx), Word (.docx) or text file.`);
    if (kind === "table") rows = Math.max(0, raw.split(/\r\n?|\n/).filter((l) => l.trim()).length - 1);
  }
  const { text, truncated } = fitText(raw);
  if (!text) throw new Error(`${file.name} has no text in it.`);
  return { name: file.name, kind, text, ...(rows === undefined ? {} : { rows }), ...(truncated ? { truncated: true } : {}) };
}
