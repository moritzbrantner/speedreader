"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";

import { detectPastedKind, isPdfFile, isWebAddress, type PastedKind } from "./import-detection";

export type ImportRequest =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "web"; address: string }>
  | Readonly<{ kind: "pdf"; file: File }>;

export type ImportOutcome = Readonly<{ ok: true }> | Readonly<{ ok: false; message: string }>;

type ImportDialogProps = Readonly<{
  extractionUrl: string | undefined;
  remoteReaderPrefix: string | undefined;
  onClose: () => void;
  /** Loads the source; `isCurrent` turns false once the reader cancels. */
  onImport: (
    request: ImportRequest,
    report: (message: string) => void,
    isCurrent: () => boolean,
  ) => Promise<ImportOutcome>;
  onOpenLocalFile: (() => void) | undefined;
}>;

/** Rendered only while open, so every opening starts empty. */
export function ImportDialog({
  extractionUrl,
  remoteReaderPrefix,
  onClose,
  onImport,
  onOpenLocalFile,
}: ImportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attempt = useRef(0);
  const [value, setValue] = useState("");
  const [file, setFile] = useState<File | undefined>();
  const [chosenKind, setChosenKind] = useState<PastedKind | undefined>();
  const [progress, setProgress] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      attempt.current += 1;
      element?.close();
    };
  }, []);

  const importing = progress !== undefined;
  const kind = file === undefined ? chosenKind ?? detectPastedKind(value) : "pdf";
  const hasContent = file !== undefined || value.trim() !== "";

  const chooseFile = (candidate: File | undefined) => {
    if (candidate === undefined) { return; }
    if (!isPdfFile(candidate)) {
      setError(`${candidate.name || "This file"} is not a PDF. Only PDF files, text and web addresses can be imported.`);
      return;
    }
    setError(undefined);
    setFile(candidate);
  };

  const handlePaste = (event: ClipboardEvent) => {
    if (importing) { return; }
    const pastedFile = event.clipboardData.files[0];
    const pastedText = event.clipboardData.getData("text/plain");
    if (pastedFile !== undefined && pastedText === "") {
      event.preventDefault();
      chooseFile(pastedFile);
      return;
    }
    // Paste works anywhere in the dialog; the text field keeps its own paste behavior.
    if (event.target instanceof HTMLTextAreaElement || pastedText === "") { return; }
    event.preventDefault();
    setFile(undefined);
    setError(undefined);
    setChosenKind(undefined);
    setValue(pastedText);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!hasContent || importing) { return; }
    if (kind === "web" && !isWebAddress(value)) {
      setError("This is not a web address. An address looks like https://example.com/article.");
      return;
    }

    attempt.current += 1;
    const thisAttempt = attempt.current;
    const isCurrent = () => attempt.current === thisAttempt;
    const report = (message: string) => { if (isCurrent()) { setProgress(message); } };
    let request: ImportRequest;
    if (file !== undefined) { request = { kind: "pdf", file }; }
    else if (kind === "web") { request = { kind: "web", address: value }; }
    else { request = { kind: "text", text: value }; }

    setError(undefined);
    setProgress("Importing…");
    let outcome: ImportOutcome;
    try {
      outcome = await onImport(request, report, isCurrent);
    } catch (failure) {
      outcome = { ok: false, message: failure instanceof Error ? failure.message : "The import failed unexpectedly." };
    }
    if (!isCurrent()) { return; }
    setProgress(undefined);
    if (outcome.ok) { onClose(); }
    else { setError(outcome.message); }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="import-heading"
      className="import-dialog"
      onClose={() => { if (dialog.current?.open !== true) { onClose(); } }}
      onPaste={handlePaste}
    >
      <form className="import-form" onSubmit={(event) => void submit(event)}>
        <h2 id="import-heading">Import</h2>
        {file === undefined ? (
          <label className="field">
            Paste text or a web address
            <textarea
              autoFocus
              disabled={importing}
              rows={6}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError(undefined);
                if (event.target.value.trim() === "") { setChosenKind(undefined); }
              }}
            />
          </label>
        ) : (
          <div className="import-file">
            <span>{`${file.name} (${formatSize(file.size)})`}</span>
            <button type="button" disabled={importing} onClick={() => { setFile(undefined); setError(undefined); }}>Remove</button>
          </div>
        )}
        {file === undefined ? (
          <label className="field">
            Or choose a PDF
            <input
              type="file"
              accept="application/pdf"
              disabled={importing}
              onChange={(event) => chooseFile(event.target.files?.[0])}
            />
          </label>
        ) : null}
        {onOpenLocalFile === undefined ? null : (
          <button type="button" disabled={importing} onClick={onOpenLocalFile}>Open local text or PDF</button>
        )}
        {file === undefined && hasContent ? (
          <fieldset className="import-kind" disabled={importing}>
            <legend>Import this as</legend>
            <label>
              <input type="radio" name="import-kind" checked={kind === "text"} onChange={() => { setChosenKind("text"); setError(undefined); }} />
              Text
            </label>
            <label>
              <input type="radio" name="import-kind" checked={kind === "web"} onChange={() => { setChosenKind("web"); setError(undefined); }} />
              Web page
            </label>
          </fieldset>
        ) : null}
        {hasContent ? <p className="note">{privacyNote(kind, extractionUrl, remoteReaderPrefix)}</p> : null}
        {progress === undefined ? null : <p role="status">{progress}</p>}
        {error === undefined ? null : <p className="import-error" role="alert">{error}</p>}
        <div className="import-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit" disabled={!hasContent || importing}>
            {importLabel(kind)}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function importLabel(kind: ImportRequest["kind"]): string {
  switch (kind) {
    case "pdf": return "Import PDF";
    case "web": return "Import web page";
    case "text": return "Import text";
  }
}

function privacyNote(
  kind: ImportRequest["kind"],
  extractionUrl: string | undefined,
  remoteReaderPrefix: string | undefined,
): string {
  switch (kind) {
    case "text":
      return "The text stays on this device.";
    case "pdf":
      return extractionUrl === undefined || extractionUrl === ""
        ? "The PDF is read on this device and is not uploaded. Scanned pages need a text recognition model, which is downloaded the first time."
        : "The PDF is sent to this site's extraction service, which reads the text.";
    case "web":
      if (remoteReaderPrefix === "") { return "Your browser opens the page directly. Many sites do not allow that."; }
      return `Your browser tries to open the page directly. If the site does not allow that, the address is sent to ${remoteReaderName(remoteReaderPrefix)}, an outside service that opens the page and sends back its text.`;
  }
}

export function remoteReaderName(prefix: string | undefined): string {
  if (prefix === undefined) { return "Jina Reader (r.jina.ai)"; }
  try { return new URL(prefix).hostname; } catch { return "a remote reader"; }
}

function formatSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1_000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
