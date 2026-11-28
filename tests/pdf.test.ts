// Run: npm test
import assert from "node:assert/strict";
import { jpegPdf, pdfFileName } from "../src/pdf.ts";

const fakeJpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
const bytes = jpegPdf([0, 1, 2].map(() => ({ jpeg: fakeJpeg, width: 10, height: 14 })));
const text = new TextDecoder("latin1").decode(bytes);

// AC-PDF-01 structure: 3 A4 pages, every xref offset points at its object, startxref points at xref
assert.equal(text.match(/\/Type \/Page /g)?.length, 3);
assert.match(text, /\/Count 3/);
assert.match(text, /\/MediaBox \[0 0 595\.28 841\.89\]/);
const xrefAt = Number(text.match(/startxref\n(\d+)/)![1]);
assert.equal(text.slice(xrefAt, xrefAt + 4), "xref");
const rows = text.slice(xrefAt).split("\n").slice(3).filter((r) => r.endsWith(" n "));
assert.equal(rows.length, 3 * 3 + 2);
rows.forEach((r, i) => assert.equal(text.slice(Number(r.slice(0, 10))).split("\n")[0], `${i + 1} 0 obj`));
assert.ok(text.endsWith("%%EOF\n"));

// File names: readable, safe, always .pdf
assert.equal(pdfFileName("Math II", "Week 05: Double Integrals"), "Math_II_Week_05_Double_Integrals.pdf");
assert.equal(pdfFileName("ทั่วไป", "../../etc/passwd"), "ทั่วไป_etc_passwd.pdf");
assert.equal(pdfFileName("", " "), "notes.pdf");
// BUG-16: an emoji at the 80-char cut stays whole, so encodeURIComponent never sees a lone surrogate
const long = pdfFileName("x".repeat(78), "😀😀");
assert.equal(Array.from(long.slice(0, -4)).length, 80);
assert.doesNotThrow(() => encodeURIComponent(long));

console.log("pdf tests passed");
