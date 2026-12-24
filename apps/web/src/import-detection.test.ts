import { expect, test } from "bun:test";

import { detectPastedKind, isWebAddress, pdfFailureMessage, pdfProgressMessage } from "./import-detection";

test("recognizes web addresses and leaves everything else as text", () => {
  for (const address of ["https://example.com/article", " http://localhost:3000 ", "example.org", "news.example/a?b=c"]) {
    expect(detectPastedKind(address)).toBe("web");
  }
  for (const text of ["", "word", "End.", "e.g.", "3.14", "See https://example.com for more", "ftp://example.com"]) {
    expect(detectPastedKind(text)).toBe("text");
  }
});

test("rejects text with spaces as a web address", () => {
  expect(isWebAddress("not a url")).toBe(false);
  expect(isWebAddress("localhost:3000")).toBe(false);
  expect(isWebAddress("example.com")).toBe(true);
});

test("names the scanned page being recognized and explains an unreadable PDF", () => {
  expect(pdfProgressMessage({ stage: "recognizing", pageNumber: 2, pageCount: 5 })).toContain("page 2 of 5");
  expect(pdfFailureMessage("unable to parse PDF: couldn't parse input")).toContain("could not be read as a PDF");
  expect(pdfFailureMessage("Unable to download browser OCR model (503).")).toContain("503");
});
