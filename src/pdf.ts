// Minimal PDF writer: one full-page JPEG per page (no dependency). Checked by tests/pdf.test.ts
// ponytail: pages are raster (2× ≈ 190 dpi); write vector paths if print quality ever matters
export const A4_PT = [595.28, 841.89];

// pt: page size in points (default A4 portrait; imported PDF pages keep their own shape)
export function jpegPdf(pages: { jpeg: Uint8Array; width: number; height: number; pt?: number[] }[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], offsets: number[] = [];
  let size = 0;
  const push = (d: string | Uint8Array) => {
    const b = typeof d === "string" ? enc.encode(d) : d;
    parts.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = size;
    push(`${n} 0 obj\n${body}\n`);
    if (stream) push(stream), push("\nendstream");
    push("\nendobj\n");
  };
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  push("%PDF-1.4\n%âãÏÓ\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((p, i) => {
    const page = 3 + i * 3, img = page + 1, content = page + 2, [W, H] = (p.pt ?? A4_PT).map((v) => +v.toFixed(2));
    const draw = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`);
    obj(img, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream`, p.jpeg);
    obj(content, `<< /Length ${draw.length} >>\nstream`, draw);
  });
  const count = 3 + pages.length * 3, xref = size;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) out.set(b, at), (at += b.length);
  return out;
}

// "Math II" + "Week 05: Double Integrals" → "Math_II_Week_05_Double_Integrals.pdf" (Thai kept; path/illegal chars removed)
export function pdfFileName(subject: string, title: string) {
  const clean = `${subject} ${title}`.replace(/[\\/:*?"<>|.]+/g, " ").trim().replace(/\s+/g, "_");
  const base = Array.from(clean).slice(0, 80).join(""); // by code point: never split an emoji (URI encoding would fail)
  return `${base || "notes"}.pdf`;
}
