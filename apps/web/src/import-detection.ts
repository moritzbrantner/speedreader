import { normalizeWebUrl } from "@speedreader/webpage-extraction";

import type { BrowserPdfExtractionProgress } from "./browser-pdf-extraction";

export type PastedKind = "text" | "web";

export function detectPastedKind(value: string): PastedKind {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) { return isWebAddress(trimmed) ? "web" : "text"; }
  // Without a scheme only something like "example.org/page" counts, so a single pasted word stays text.
  return /^[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(trimmed) && isWebAddress(trimmed)
    ? "web"
    : "text";
}

export function isWebAddress(value: string): boolean {
  const trimmed = value.trim();
  return !/\s/.test(trimmed) && normalizeWebUrl(trimmed) !== undefined;
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

export function pdfProgressMessage(progress: BrowserPdfExtractionProgress | undefined): string {
  switch (progress?.stage) {
    case "loadingOcr":
      return "Downloading the text recognition model for scanned pages…";
    case "rendering":
    case "recognizing":
      return `Recognizing the text on scanned page ${progress.pageNumber} of ${progress.pageCount}…`;
    case "assembling":
      return "Putting the pages together…";
    default:
      return "Reading the PDF…";
  }
}

export function pdfFailureMessage(message: string): string {
  return message.startsWith("unable to parse PDF")
    ? "This file could not be read as a PDF. It may be damaged or protected with a password."
    : message;
}
