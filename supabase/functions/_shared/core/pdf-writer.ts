/**
 * Small layout helper over pdf-lib: headings, wrapped paragraphs, key/value
 * blocks, tables, automatic page breaks and "page X of Y" footers.
 * Built-in Helvetica (WinAnsi), so text is sanitised to Latin-1.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const W = 612, H = 792, M = 48, CW = W - 2 * M;
const C = {
  text: rgb(0.06, 0.09, 0.16), muted: rgb(0.39, 0.45, 0.55), line: rgb(0.89, 0.91, 0.94),
  navy: rgb(0.06, 0.09, 0.16), red: rgb(0.73, 0.11, 0.11), amber: rgb(0.71, 0.33, 0.04), green: rgb(0.02, 0.47, 0.34),
};
export type Tone = keyof typeof C;

export const pdfSafe = (v: unknown) =>
  String(v ?? "")
    .replace(/[−–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[≤]/g, "<=").replace(/[≥]/g, ">=").replace(/[×]/g, "x")
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, "?");

export class PdfWriter {
  doc!: PDFDocument;
  private f!: PDFFont;
  private b!: PDFFont;
  private page!: PDFPage;
  private y = 0;

  static async create(title: string, footer: string): Promise<PdfWriter> {
    const w = new PdfWriter();
    w.doc = await PDFDocument.create();
    w.doc.setTitle(pdfSafe(title));
    w.doc.setCreator("Vettly");
    w.doc.setProducer("Vettly FSVP inspection export");
    w.f = await w.doc.embedFont(StandardFonts.Helvetica);
    w.b = await w.doc.embedFont(StandardFonts.HelveticaBold);
    w.footerText = footer;
    w.newPage();
    return w;
  }
  private footerText = "";

  newPage() {
    this.page = this.doc.addPage([W, H]);
    this.y = H - M;
  }
  private ensure(h: number) {
    if (this.y - h < M + 24) this.newPage();
  }
  private width(s: string, size: number, bold = false) {
    return (bold ? this.b : this.f).widthOfTextAtSize(pdfSafe(s), size);
  }
  wrap(s: string, size: number, maxW: number, bold = false): string[] {
    const out: string[] = [];
    for (const para of pdfSafe(s).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const t = line ? `${line} ${word}` : word;
        if (this.width(t, size, bold) > maxW && line) { out.push(line); line = word; } else line = t;
      }
      out.push(line);
    }
    return out;
  }
  private draw(s: string, x: number, size: number, opt: { bold?: boolean; tone?: Tone } = {}) {
    this.page.drawText(pdfSafe(s), { x, y: this.y - size, size, font: opt.bold ? this.b : this.f, color: C[opt.tone ?? "text"] });
  }

  title(s: string, sub?: string) {
    this.ensure(60);
    this.page.drawRectangle({ x: M, y: this.y - 4, width: CW, height: 4, color: C.navy });
    this.y -= 14;
    for (const l of this.wrap(s, 18, CW, true)) { this.draw(l, M, 18, { bold: true }); this.y -= 22; }
    if (sub) for (const l of this.wrap(sub, 10, CW)) { this.draw(l, M, 10, { tone: "muted" }); this.y -= 13; }
    this.y -= 8;
  }
  heading(s: string) {
    this.ensure(40);
    this.y -= 6;
    this.draw(s, M, 12.5, { bold: true });
    this.y -= 17;
    this.page.drawLine({ start: { x: M, y: this.y + 2 }, end: { x: M + CW, y: this.y + 2 }, thickness: 0.6, color: C.line });
    this.y -= 6;
  }
  para(s: string, opt: { size?: number; tone?: Tone; bold?: boolean; indent?: number } = {}) {
    const size = opt.size ?? 9.5;
    const x = M + (opt.indent ?? 0);
    for (const l of this.wrap(s, size, CW - (opt.indent ?? 0), opt.bold)) {
      this.ensure(size + 4);
      this.draw(l, x, size, opt);
      this.y -= size + 3.5;
    }
    this.y -= 3;
  }
  kv(rows: [string, unknown][], labelW = 150) {
    for (const [k, v] of rows) {
      const lines = this.wrap(v === null || v === undefined || v === "" ? "-" : String(v), 9.5, CW - labelW);
      this.ensure(lines.length * 13 + 2);
      this.draw(k, M, 9, { tone: "muted" });
      for (const l of lines) { this.page.drawText(pdfSafe(l), { x: M + labelW, y: this.y - 9.5, size: 9.5, font: this.f, color: C.text }); this.y -= 13; }
    }
    this.y -= 4;
  }
  table(headers: string[], rows: unknown[][], widths: number[]) {
    const total = widths.reduce((a, b) => a + b, 0);
    const ws = widths.map((w) => (w / total) * CW);
    const drawRow = (cells: unknown[], bold: boolean) => {
      const wrapped = cells.map((c, i) => this.wrap(c === null || c === undefined || c === "" ? "-" : String(c), 8.5, ws[i] - 6, bold));
      const h = Math.max(...wrapped.map((w) => w.length)) * 11 + 6;
      this.ensure(h);
      let x = M;
      if (bold) this.page.drawRectangle({ x: M, y: this.y - h, width: CW, height: h, color: rgb(0.95, 0.96, 0.98) });
      wrapped.forEach((lines, i) => {
        lines.forEach((l, j) => this.page.drawText(pdfSafe(l), { x: x + 3, y: this.y - 11 - j * 11, size: 8.5, font: bold ? this.b : this.f, color: C.text }));
        x += ws[i];
      });
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: M + CW, y: this.y }, thickness: 0.4, color: C.line });
    };
    drawRow(headers, true);
    for (const r of rows) drawRow(r, false);
    this.y -= 8;
  }
  spacer(h = 8) { this.y -= h; }

  async finish(): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => {
      p.drawText(pdfSafe(`${this.footerText} · page ${i + 1} of ${pages.length}`), { x: M, y: 24, size: 7.5, font: this.f, color: C.muted });
    });
    return await this.doc.save();
  }
}
