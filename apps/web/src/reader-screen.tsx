"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { chunkText, type ReaderSettings } from "@moritzbrantner/speed-reading/core";
import { readerFixture } from "@moritzbrantner/speed-reading/fixture";
import { createReadingDocument } from "@moritzbrantner/speed-reading/persistence";
import { useDurableSpeedReader } from "@moritzbrantner/speed-reading/react";

import {
  extractPdfDocument,
  type DocumentTextRole,
  type ExtractionResult,
  type ReadingDocument,
} from "./extraction";
import { pdfFailureMessage, pdfProgressMessage } from "./import-detection";
import {
  ImportDialog,
  remoteReaderName,
  type ImportOutcome,
  type ImportRequest,
} from "./import-dialog";
import { placeInChunks, remainingMilliseconds, timeLeftLabel } from "./reading-place";
import { extractWebPageDocument } from "./webpage-extraction";
import {
  isDesktopShell,
  openDesktopDocument,
  type DesktopExtractionProgress,
} from "./desktop-extraction";
import { createPlatformReaderPersistence } from "./platform-persistence";
import { SemanticPagePreviews } from "./semantic-page-previews";
import {
  createSpeedreaderSettingsController,
  type SpeedreaderSettingsController,
} from "./settings-foundation";
import {
  projectDocumentText,
  regionIncludedBySemanticFilters,
  semanticReviewRegions,
  semanticRoleStats,
  type SemanticFilterMode,
  type SemanticRegionOverrides,
  type SemanticRoleModes,
} from "./semantic-filter";

const initialDocument = createReadingDocument({
  id: "local-draft",
  title: "Local draft",
  text: readerFixture,
  source: "plain-text",
  updatedAt: "1970-01-01T00:00:00.000Z",
});
const readerPersistence = createPlatformReaderPersistence();

export function ReaderScreen() {
  const [extraction, setExtraction] = useState<ExtractionResult | undefined>();
  const [importError, setImportError] = useState<string | undefined>();
  const [importStatus, setImportStatus] = useState<string | undefined>();
  const [importOpen, setImportOpen] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<File | undefined>();
  const [desktopAvailable, setDesktopAvailable] = useState(false);
  const [desktopProgress, setDesktopProgress] = useState<DesktopExtractionProgress | undefined>();
  const [semanticRoleModes, setSemanticRoleModes] = useState<SemanticRoleModes>({});
  const [semanticRegionOverrides, setSemanticRegionOverrides] = useState<SemanticRegionOverrides>({});
  const [settingsController, setSettingsController] = useState<SpeedreaderSettingsController | undefined>();
  const [settingsStatus, setSettingsStatus] = useState<string | undefined>();
  const reader = useDurableSpeedReader({ initialDocument, persistence: readerPersistence });
  const changedBeforeController = useRef<ReaderSettings | undefined>(undefined);
  const applyReaderSettings = useCallback((settings: ReaderSettings) => {
    if (reader.settings.wordsPerMinute !== settings.wordsPerMinute) {
      reader.setWordsPerMinute(settings.wordsPerMinute);
    }
    const chunkSizeChanged = reader.settings.chunkSize !== settings.chunkSize;
    const segmentationChanged = reader.settings.segmentation !== settings.segmentation;
    if (!chunkSizeChanged && !segmentationChanged) { return; }

    // Splitting the text differently starts a new session; go back to the word being read.
    const place = placeInChunks(
      reader.chunks,
      reader.progress.chunkIndex,
      chunkText(reader.readingText, settings.chunkSize, settings.segmentation),
    );
    if (chunkSizeChanged) { reader.setChunkSize(settings.chunkSize); }
    if (segmentationChanged) { reader.setSegmentation(settings.segmentation); }
    reader.seek(place);
    if (reader.isPlaying) { reader.play(); }
  }, [reader]);
  const finished = reader.progress.totalChunks > 0
    && reader.progress.chunkIndex >= reader.progress.totalChunks;
  const empty = reader.progress.totalChunks === 0;
  const toggle = useCallback(() => {
    if (reader.isPlaying) { reader.pause(); return; }
    if (finished) { reader.seek(0); }
    reader.play();
  }, [finished, reader]);
  const { chunks } = reader;
  const { wordsPerMinute } = reader.settings;
  const remaining = useMemo(() => remainingMilliseconds(chunks, wordsPerMinute), [chunks, wordsPerMinute]);

  useEffect(() => {
    setDesktopAvailable(isDesktopShell());
  }, []);

  useEffect(() => {
    if (!reader.restored) { return; }
    let active = true;

    void createSpeedreaderSettingsController(reader.settings)
      .then((controller) => {
        if (!active) {
          controller.dispose();
          return;
        }
        const changed = changedBeforeController.current;
        const snapshot = changed === undefined ? controller.snapshot() : controller.setReaderSettings(changed);
        setSettingsController(controller);
        setSettingsStatus(controller.restoreNotice);
        setSemanticRoleModes(snapshot.semanticRoleModes);
        // A change made while the stored settings were loading is newer than what they hold.
        if (changed === undefined) { applyReaderSettings(snapshot.reader); }
      })
      .catch((error) => {
        if (!active) { return; }
        setSettingsStatus(
          error instanceof Error
            ? `Shared settings are unavailable: ${error.message}`
            : "Shared settings are unavailable.",
        );
      });

    return () => {
      active = false;
    };
  }, [reader.restored]);

  useEffect(() => () => settingsController?.dispose(), [settingsController]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (importOpen || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
      const target = event.target instanceof Element ? event.target : document.body;
      // Focused controls keep the keys they use themselves; a slider has no use for Space.
      if (event.code === "Space" && !target.matches("input:not([type=range]), textarea, select, button, summary")) {
        event.preventDefault();
        if (!event.repeat) { toggle(); }
      }
      if (target.matches("input, textarea, select")) { return; }
      if (event.code === "ArrowLeft") { reader.seek(reader.progress.chunkIndex - 1); }
      if (event.code === "ArrowRight") { reader.seek(reader.progress.chunkIndex + 1); }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [importOpen, reader, toggle]);

  const updateReaderSettings = (settings: ReaderSettings) => {
    if (settingsController === undefined) { changedBeforeController.current = settings; }
    const effective = settingsController?.setReaderSettings(settings).reader ?? settings;
    applyReaderSettings(effective);
  };

  const openExtractedDocument = (
    title: string,
    source: "pdf" | "plain-text" | "web",
    document: ReadingDocument,
  ) => {
    setSemanticRegionOverrides({});
    reader.openDocument(createReadingDocument({
      title,
      text: document.text,
      source,
      updatedAt: new Date().toISOString(),
    }));
  };

  const importPdf = async (
    file: File,
    report: (message: string) => void,
    isCurrent: () => boolean,
  ): Promise<ImportOutcome> => {
    const result = await extractPdfDocument(
      file,
      process.env.NEXT_PUBLIC_EXTRACTION_URL,
      undefined,
      undefined,
      (progress) => report(pdfProgressMessage(progress)),
    );
    if (!result.ok) { return { ok: false, message: pdfFailureMessage(result.message) }; }
    if (!isCurrent()) { return { ok: true }; }
    if (result.document.text.trim() === "") {
      return { ok: false, message: "No readable text was found in this PDF." };
    }
    setExtraction(result);
    setPreviewPdf(file);
    openExtractedDocument(file.name, "pdf", result.document);
    const pageCount = result.document.pages.length;
    setImportStatus(`Imported ${file.name}, ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`);
    return { ok: true };
  };

  const importWebPage = async (
    address: string,
    report: (message: string) => void,
    isCurrent: () => boolean,
  ): Promise<ImportOutcome> => {
    report("Opening the web page…");
    const remoteReaderPrefix = process.env.NEXT_PUBLIC_WEB_READER_PREFIX;
    const result = await extractWebPageDocument(address, { remoteReaderPrefix });
    if (!result.ok) { return result; }
    if (!isCurrent()) { return { ok: true }; }
    setExtraction({ ok: true, document: result.document });
    setPreviewPdf(undefined);
    openExtractedDocument(result.title, "web", result.document);
    const imported = `Imported ${result.title} from ${new URL(result.url).hostname}.`;
    setImportStatus(
      result.extractionMode === "browser"
        ? imported
        : `${imported} The site did not let your browser open the page, so ${remoteReaderName(remoteReaderPrefix)} fetched it.`,
    );
    return { ok: true };
  };

  const importText = (text: string): ImportOutcome => {
    setExtraction(undefined);
    setPreviewPdf(undefined);
    setImportStatus(undefined);
    setSemanticRegionOverrides({});
    reader.openDocument(createReadingDocument({
      title: "Pasted text",
      text,
      source: "plain-text",
      updatedAt: new Date().toISOString(),
    }));
    return { ok: true };
  };

  const importSource = async (
    request: ImportRequest,
    report: (message: string) => void,
    isCurrent: () => boolean,
  ): Promise<ImportOutcome> => {
    switch (request.kind) {
      case "pdf": return importPdf(request.file, report, isCurrent);
      case "web": return importWebPage(request.address, report, isCurrent);
      case "text": return importText(request.text);
    }
  };

  // Extractors report expected failures as results; this only catches unexpected rejections.
  const reportImportFailure = (error: unknown) => {
    setDesktopProgress(undefined);
    setImportError(error instanceof Error ? error.message : "The import failed unexpectedly.");
  };

  const openNativeDocument = async () => {
    setImportOpen(false);
    setImportError(undefined);
    setImportStatus(undefined);
    setPreviewPdf(undefined);
    const result = await openDesktopDocument(setDesktopProgress);
    setDesktopProgress(undefined);
    if (result.status === "opened") {
      openExtractedDocument(
        result.fileName,
        result.fileName.toLowerCase().endsWith(".pdf") ? "pdf" : "plain-text",
        result.document,
      );
      setExtraction({ ok: true, document: result.document });
    } else if (result.status === "error") {
      setImportError(result.message);
    }
  };

  const applySemanticProjection = (
    roleModes: SemanticRoleModes,
    regionOverrides: SemanticRegionOverrides,
  ) => {
    if (!extraction?.ok) { return; }
    reader.setReadingText(projectDocumentText(extraction.document, roleModes, regionOverrides));
  };

  const updateSemanticRole = (role: DocumentTextRole, mode: SemanticFilterMode) => {
    let nextRoleModes: SemanticRoleModes;
    if (settingsController !== undefined) {
      nextRoleModes = settingsController.setSemanticRoleMode(role, mode).semanticRoleModes;
    } else {
      const fallback: Partial<Record<DocumentTextRole, SemanticFilterMode>> = {
        ...semanticRoleModes,
      };
      if (mode === "default") { delete fallback[role]; }
      else { fallback[role] = mode; }
      nextRoleModes = fallback;
    }
    setSemanticRoleModes(nextRoleModes);
    applySemanticProjection(nextRoleModes, semanticRegionOverrides);
  };

  const updateSemanticRegion = (key: string, included: boolean) => {
    const nextRegionOverrides = { ...semanticRegionOverrides, [key]: included };
    setSemanticRegionOverrides(nextRegionOverrides);
    applySemanticProjection(semanticRoleModes, nextRegionOverrides);
  };

  const clearSemanticRegion = (key: string) => {
    const nextRegionOverrides = { ...semanticRegionOverrides };
    delete nextRegionOverrides[key];
    setSemanticRegionOverrides(nextRegionOverrides);
    applySemanticProjection(semanticRoleModes, nextRegionOverrides);
  };

  const resetSemanticFilters = () => {
    const nextRoleModes =
      settingsController?.resetSemanticRoleModes().semanticRoleModes ?? {};
    setSemanticRoleModes(nextRoleModes);
    setSemanticRegionOverrides({});
    if (extraction?.ok) {
      reader.setReadingText(projectDocumentText(extraction.document, nextRoleModes, {}));
    }
  };

  const semanticStats = extraction?.ok
    ? semanticRoleStats(extraction.document, semanticRoleModes, semanticRegionOverrides)
    : [];
  const reviewRegions = extraction?.ok ? semanticReviewRegions(extraction.document) : [];
  const hasSemanticMetadata = semanticStats.some((stats) => stats.regionCount > 0);
  const hasSemanticOverrides =
    Object.keys(semanticRoleModes).length > 0 || Object.keys(semanticRegionOverrides).length > 0;

  const openImport = () => {
    reader.pause();
    setImportError(undefined);
    setImportOpen(true);
  };
  const closeImport = useCallback(() => setImportOpen(false), []);

  const longestWord = Math.max(4, ...(reader.currentChunk?.words ?? []).map((word) => word.length));
  const documentTitle = reader.document.id === initialDocument.id
    ? (reader.document.text === readerFixture ? "Example text. Import your own to begin." : "Your text")
    : reader.document.title;
  let positionLabel = `${reader.settings.chunkSize === 1 ? "Word" : "Step"} ${reader.progress.chunkIndex + 1} of ${reader.progress.totalChunks}`;
  let playLabel = reader.isPlaying ? "Pause" : "Play";
  if (empty) { positionLabel = "Import or type a text to begin"; }
  if (finished) {
    positionLabel = "End of the text";
    playLabel = "Read again";
  }

  return (
    <main className="page">
      <header className="page-header">
        <div>
          <h1>Speedreader</h1>
          <p>Read faster: the words of a text appear one after another in the same place.</p>
        </div>
        <button className="primary-button" type="button" disabled={!reader.restored} onClick={openImport}>Import</button>
      </header>
      <section aria-label="Reader" className="reader-shell">
        <div className="reader-focus" data-testid="reader-focus">
          <p className="reader-title">{documentTitle}</p>
          {/* Tapping the word is a shortcut for the Play button below, which is the accessible control. */}
          <div className="reader-stage" data-size={stageSize(reader.settings.chunkSize)} onClick={empty ? undefined : toggle}>
            <output
              aria-live={reader.isPlaying ? "off" : "polite"}
              className={reader.currentChunk === undefined ? "reader-chunk reader-chunk-message" : "reader-chunk"}
              style={{ "--longest-word": longestWord } as CSSProperties}
            >
              {reader.currentChunk?.text ?? (empty ? "No text to read yet" : "Finished")}
            </output>
          </div>
          <input
            aria-label="Position in the text"
            aria-valuetext={positionLabel}
            className="reader-progress"
            type="range"
            min={0}
            max={reader.progress.totalChunks || 1}
            step={1}
            value={reader.progress.chunkIndex}
            disabled={empty}
            onChange={(event) => reader.seek(Number(event.target.value))}
          />
          <p className="reader-position">
            <span>{positionLabel}</span>
            {empty || finished ? null : <span>{timeLeftLabel(remaining[reader.progress.chunkIndex] ?? 0)}</span>}
          </p>
          <div className="reader-controls">
            <button className="reader-control-button" type="button" disabled={reader.progress.chunkIndex === 0} onMouseDown={keepFocus} onClick={() => reader.seek(reader.progress.chunkIndex - 1)}>Previous</button>
            <button className="reader-control-button reader-play-button" type="button" disabled={empty} onMouseDown={keepFocus} onClick={toggle}>{playLabel}</button>
            <button className="reader-control-button" type="button" disabled={empty || finished} onMouseDown={keepFocus} onClick={() => reader.seek(reader.progress.chunkIndex + 1)}>Next</button>
          </div>
          <p className="note keyboard-hint"><kbd>Space</kbd> plays and pauses, <kbd>←</kbd> and <kbd>→</kbd> move one step.</p>
          <p className="note touch-hint">Tap the word to play or pause.</p>
        </div>
        <fieldset className="reader-settings" disabled={!reader.restored}>
          <legend>Reading settings</legend>
          <label className="reader-setting reader-setting-wide">
            <span>Speed: {reader.settings.wordsPerMinute} words per minute</span>
            <input
              type="range"
              min="60"
              max="1200"
              step="10"
              value={reader.settings.wordsPerMinute}
              onChange={(event) =>
                updateReaderSettings({
                  ...reader.settings,
                  wordsPerMinute: Number(event.target.value),
                })}
            />
          </label>
          <label className="reader-setting">
            <span>Words at a time</span>
            <select
              value={reader.settings.chunkSize}
              onChange={(event) =>
                updateReaderSettings({
                  ...reader.settings,
                  chunkSize: Number(event.target.value),
                })}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </label>
          <label className="reader-setting">
            <span>Split words at</span>
            <select
              value={reader.settings.segmentation}
              onChange={(event) =>
                updateReaderSettings({
                  ...reader.settings,
                  segmentation: event.target.value as ReaderSettings["segmentation"],
                })}
            >
              <option value="whitespace">Spaces</option>
              <option value="punctuation">Spaces and punctuation</option>
            </select>
          </label>
        </fieldset>
      </section>
      {importStatus !== undefined ? <p role="status">{importStatus}</p> : null}
      {desktopProgress !== undefined ? <p role="status">{desktopProgressMessage(desktopProgress)}</p> : null}
      {settingsStatus !== undefined ? <p role="status">{settingsStatus}</p> : null}
      {importError !== undefined ? <p role="alert">{importError}</p> : null}
      <label className="field">
        Source text
        <textarea
          // Text typed before the saved text is loaded would be replaced by it.
          disabled={!reader.restored}
          aria-describedby="source-text-note"
          value={reader.document.text}
          onChange={(event) => {
            setExtraction(undefined);
            setImportError(undefined);
            setImportStatus(undefined);
            setPreviewPdf(undefined);
            setSemanticRegionOverrides({});
            reader.setText(event.target.value);
          }}
          rows={8}
        />
        <span className="note" id="source-text-note">You can edit the text here. Reading then starts again from the beginning.</span>
      </label>
      {extraction?.ok && hasSemanticMetadata ? (
        <section aria-labelledby="semantic-filters-heading" style={{ display: "grid", gap: 16 }}>
          <div style={{ alignItems: "start", display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between" }}>
            <div style={{ maxWidth: 720 }}>
              <h2 id="semantic-filters-heading">Choose what is read</h2>
              <p>
                The import sorted this document into headings, body text, footnotes and other parts. Choose which parts to read. Nothing is removed from the document.
              </p>
            </div>
            <button type="button" disabled={!hasSemanticOverrides} onClick={resetSemanticFilters}>
              Reset choices
            </button>
          </div>
          {previewPdf === undefined ? null : (
            <SemanticPagePreviews
              file={previewPdf}
              document={extraction.document}
              roleModes={semanticRoleModes}
              regionOverrides={semanticRegionOverrides}
            />
          )}
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead>
                <tr>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Part</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Read by default</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Read now</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Choice</th>
                </tr>
              </thead>
              <tbody>
                {semanticStats.filter((stats) => stats.regionCount > 0).map((stats) => (
                  <tr key={stats.role} style={{ borderTop: "1px solid currentColor" }}>
                    <th scope="row" style={{ padding: 8, textAlign: "left" }}>{semanticLabel(stats.role)}</th>
                    <td style={{ padding: 8 }}>{`${stats.defaultIncludedCount} of ${stats.regionCount}`}</td>
                    <td style={{ padding: 8 }}>{`${stats.effectiveIncludedCount} of ${stats.regionCount}`}</td>
                    <td style={{ padding: 8 }}>
                      <select
                        aria-label={`${semanticLabel(stats.role)} choice`}
                        value={semanticRoleModes[stats.role] ?? "default"}
                        onChange={(event) => updateSemanticRole(stats.role, event.target.value as SemanticFilterMode)}
                      >
                        <option value="default">Default</option>
                        <option value="include">Read all</option>
                        <option value="exclude">Skip all</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {reviewRegions.length > 0 ? (
            <details>
              <summary>Check single passages ({reviewRegions.length})</summary>
              <p>A choice made here applies to one passage only and wins over the choice for its part.</p>
              <div style={{ display: "grid", gap: 8 }}>
                {reviewRegions.map(({ key, pageNumber, region }) => {
                  const included = regionIncludedBySemanticFilters(
                    pageNumber,
                    region,
                    semanticRoleModes,
                    semanticRegionOverrides,
                  );
                  const overridden = Object.prototype.hasOwnProperty.call(semanticRegionOverrides, key);
                  return (
                    <div key={key} style={{ borderTop: "1px solid currentColor", display: "grid", gap: 6, padding: "10px 0" }}>
                      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: 10 }}>
                        <label style={{ alignItems: "center", display: "flex", gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={included}
                            onChange={(event) => updateSemanticRegion(key, event.target.checked)}
                          />
                          Include
                        </label>
                        <strong>{`${semanticLabel(region.role)} · page ${pageNumber}`}</strong>
                        {region.confidence === null ? null : <span>{`${region.confidence}% sure`}</span>}
                        {overridden ? (
                          <button type="button" onClick={() => clearSemanticRegion(key)}>
                            Use the choice for this part
                          </button>
                        ) : null}
                      </div>
                      <div>{region.text}</div>
                      {region.evidence.length > 0 ? (
                        <small>{`Recognized by: ${region.evidence.map(semanticLabel).join(", ")}`}</small>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}
      <footer className="note">
        <a href="https://github.com/moritzbrantner/speedreader">Source code on GitHub</a>
      </footer>
      {importOpen ? (
        <ImportDialog
          extractionUrl={process.env.NEXT_PUBLIC_EXTRACTION_URL}
          remoteReaderPrefix={process.env.NEXT_PUBLIC_WEB_READER_PREFIX}
          onClose={closeImport}
          onImport={importSource}
          onOpenLocalFile={desktopAvailable
            ? () => { openNativeDocument().catch(reportImportFailure); }
            : undefined}
        />
      ) : null}
    </main>
  );
}

// A click on a reader button leaves the focus alone, so Space still plays and pauses afterwards.
function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

function stageSize(chunkSize: number): "large" | "medium" | "small" {
  if (chunkSize === 1) { return "large"; }
  return chunkSize <= 4 ? "medium" : "small";
}

function semanticLabel(value: string): string {
  const spaced = value.replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function desktopProgressMessage(progress: DesktopExtractionProgress): string {
  switch (progress.event) {
    case "selected":
      return `Opening ${progress.data.fileName}…`;
    case "reading":
      return "Reading the local document…";
    case "extractingPdf":
      return `Extracting ${progress.data.pageCount} PDF pages locally…`;
    case "recognizingPage":
      return `Recognizing scanned page ${progress.data.pageNumber} locally…`;
    case "finished":
      return `Finished extracting ${progress.data.pageCount} pages.`;
  }
}
