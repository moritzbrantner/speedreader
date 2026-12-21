"use client";

import { useCallback, useEffect, useState } from "react";
import { type ReaderSettings } from "@moritzbrantner/speed-reading/core";
import { readerFixture } from "@moritzbrantner/speed-reading/fixture";
import { createReadingDocument } from "@moritzbrantner/speed-reading/persistence";
import { useDurableSpeedReader } from "@moritzbrantner/speed-reading/react";

import {
  extractPdfDocument,
  type DocumentTextRole,
  type ExtractionResult,
  type ReadingDocument,
} from "./extraction";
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
  const [importingPdf, setImportingPdf] = useState(false);
  const [webUrl, setWebUrl] = useState("");
  const [importingWebPage, setImportingWebPage] = useState(false);
  const [webImportStatus, setWebImportStatus] = useState<string | undefined>();
  const [previewPdf, setPreviewPdf] = useState<File | undefined>();
  const [desktopAvailable, setDesktopAvailable] = useState(false);
  const [desktopProgress, setDesktopProgress] = useState<DesktopExtractionProgress | undefined>();
  const [semanticRoleModes, setSemanticRoleModes] = useState<SemanticRoleModes>({});
  const [semanticRegionOverrides, setSemanticRegionOverrides] = useState<SemanticRegionOverrides>({});
  const [settingsController, setSettingsController] = useState<SpeedreaderSettingsController | undefined>();
  const [settingsStatus, setSettingsStatus] = useState<string | undefined>();
  const reader = useDurableSpeedReader({ initialDocument, persistence: readerPersistence });
  const applyReaderSettings = useCallback((settings: ReaderSettings) => {
    if (reader.settings.wordsPerMinute !== settings.wordsPerMinute) {
      reader.setWordsPerMinute(settings.wordsPerMinute);
    }
    if (reader.settings.chunkSize !== settings.chunkSize) {
      reader.setChunkSize(settings.chunkSize);
    }
    if (reader.settings.segmentation !== settings.segmentation) {
      reader.setSegmentation(settings.segmentation);
    }
  }, [reader]);
  const toggle = useCallback(() => {
    if (reader.isPlaying) { reader.pause(); }
    else { reader.play(); }
  }, [reader]);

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
        const snapshot = controller.snapshot();
        setSettingsController(controller);
        setSettingsStatus(controller.restoreNotice);
        setSemanticRoleModes(snapshot.semanticRoleModes);
        applyReaderSettings(snapshot.reader);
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
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) { return; }
      if (event.code === "Space") {
        event.preventDefault();
        toggle();
      }
      if (event.code === "ArrowLeft") { reader.seek(reader.progress.chunkIndex - 1); }
      if (event.code === "ArrowRight") { reader.seek(reader.progress.chunkIndex + 1); }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [reader, toggle]);

  const updateReaderSettings = (settings: ReaderSettings) => {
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

  const importPdf = async (file: File | undefined) => {
    if (file === undefined) { return; }
    setImportError(undefined);
    setWebImportStatus(undefined);
    setPreviewPdf(undefined);
    setImportingPdf(true);
    const result = await extractPdfDocument(file, process.env.NEXT_PUBLIC_EXTRACTION_URL);
    setImportingPdf(false);
    if (result.ok) {
      setExtraction(result);
      setPreviewPdf(file);
      openExtractedDocument(file.name, "pdf", result.document);
    } else {
      setImportError(result.message);
    }
  };

  const importWebPage = async () => {
    if (webUrl.trim() === "") { return; }
    setImportError(undefined);
    setWebImportStatus(undefined);
    setPreviewPdf(undefined);
    setImportingWebPage(true);
    const result = await extractWebPageDocument(webUrl, {
      remoteReaderPrefix: process.env.NEXT_PUBLIC_WEB_READER_PREFIX,
    });
    setImportingWebPage(false);
    if (result.ok) {
      setExtraction({ ok: true, document: result.document });
      setWebUrl(result.url);
      openExtractedDocument(result.title, "web", result.document);
      const host = new URL(result.url).hostname;
      setWebImportStatus(
        result.extractionMode === "browser"
          ? `Imported ${result.title} from ${host} using in-browser article extraction.`
          : `Imported ${result.title} from ${host} through the remote reader fallback.`,
      );
    } else {
      setImportError(result.message);
    }
  };

  // Extractors report expected failures as results; this only catches unexpected rejections.
  const reportImportFailure = (error: unknown) => {
    setImportingPdf(false);
    setImportingWebPage(false);
    setDesktopProgress(undefined);
    setImportError(error instanceof Error ? error.message : "The import failed unexpectedly.");
  };

  const openNativeDocument = async () => {
    setImportError(undefined);
    setWebImportStatus(undefined);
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

  return (
    <main style={{ display: "grid", gap: 24, margin: "auto", maxWidth: 960, minHeight: "100dvh", padding: 24 }}>
      <header>
        <h1>Speedreader</h1>
        <p>Paste text, import a PDF, or extract the readable content from a web address. PDF OCR stays local; webpage import prefers local parsing and uses a remote reader only when a public site blocks browser access.</p>
      </header>
      <section aria-label="Reader" className="reader-shell">
        <div className="reader-focus" data-testid="reader-focus">
          <output aria-live="polite" className="reader-chunk">
            {reader.currentChunk?.text ?? "Finished"}
          </output>
          <progress
            aria-label="Reading progress"
            className="reader-progress"
            value={reader.progress.chunkIndex}
            max={reader.progress.totalChunks || 1}
          />
          <p className="reader-position">{`${reader.progress.chunkIndex} / ${reader.progress.totalChunks}`}</p>
          <div className="reader-controls">
            <button className="reader-control-button" type="button" onClick={() => reader.seek(reader.progress.chunkIndex - 1)}>Previous</button>
            <button className="reader-control-button reader-play-button" type="button" onClick={toggle}>{reader.isPlaying ? "Pause" : "Play"}</button>
            <button className="reader-control-button" type="button" onClick={() => reader.seek(reader.progress.chunkIndex + 1)}>Next</button>
          </div>
        </div>
        <fieldset className="reader-settings">
          <legend>Reading settings</legend>
          <label className="reader-setting">
            <span>Words per minute {reader.settings.wordsPerMinute}</span>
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
            <span>Words per chunk</span>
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
            <span>Text segmentation</span>
            <select
              value={reader.settings.segmentation}
              onChange={(event) =>
                updateReaderSettings({
                  ...reader.settings,
                  segmentation: event.target.value as ReaderSettings["segmentation"],
                })}
            >
              <option value="whitespace">Whitespace</option>
              <option value="punctuation">Punctuation-aware</option>
            </select>
          </label>
        </fieldset>
      </section>
      <section aria-labelledby="source-options-heading" className="source-section">
        <h2 id="source-options-heading">Choose a source</h2>
        <div className="source-options" data-testid="source-options">
          <section aria-labelledby="web-import-heading" className="source-option-card">
            <div>
              <h3 id="web-import-heading">Read a webpage</h3>
              <p>
                Paste a public web address. Speedreader extracts the main readable content and removes page chrome.
              </p>
            </div>
            <form
              aria-label="Import web page"
              onSubmit={(event) => {
                event.preventDefault();
                importWebPage().catch(reportImportFailure);
              }}
              className="source-option-form"
            >
              <label className="source-option-field">
                Web address
                <input
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  placeholder="https://example.com/article"
                  value={webUrl}
                  onChange={(event) => setWebUrl(event.target.value)}
                />
              </label>
              <button className="source-action-button" type="submit" disabled={importingWebPage || webUrl.trim() === ""}>
                Extract webpage
              </button>
            </form>
          </section>
          <section aria-labelledby="pdf-import-heading" className="source-option-card">
            <div>
              <h3 id="pdf-import-heading">Read a PDF</h3>
              <p>
                Select a PDF. Text extraction and OCR stay local before the document enters the reading pipeline.
              </p>
            </div>
            <label className="source-option-field">
              Import PDF
              <input
                type="file"
                accept="application/pdf"
                disabled={importingPdf}
                onChange={(event) => importPdf(event.target.files?.[0]).catch(reportImportFailure)}
              />
            </label>
            {desktopAvailable ? (
              <button className="source-action-button" type="button" onClick={() => openNativeDocument().catch(reportImportFailure)}>
                Open local text or PDF
              </button>
            ) : null}
          </section>
        </div>
      </section>
      <label className="source-text">
        Source text
        <textarea
          value={reader.document.text}
          onChange={(event) => {
            setExtraction(undefined);
            setImportError(undefined);
            setWebImportStatus(undefined);
            setPreviewPdf(undefined);
            setSemanticRegionOverrides({});
            reader.setText(event.target.value);
          }}
          rows={8}
        />
      </label>
      {importingPdf ? <p role="status">Extracting PDF locally… Scanned pages may load OCR models on first use.</p> : null}
      {importingWebPage ? <p role="status">Fetching and cleaning readable webpage content…</p> : null}
      {webImportStatus !== undefined ? <p role="status">{webImportStatus}</p> : null}
      {desktopProgress !== undefined ? <p role="status">{desktopProgressMessage(desktopProgress)}</p> : null}
      {settingsStatus !== undefined ? <p role="status">{settingsStatus}</p> : null}
      {importError !== undefined ? <p role="status">{importError}</p> : null}
      {extraction?.ok && webImportStatus === undefined ? <p role="status">Imported {extraction.document.pages.length} pages.</p> : null}
      {extraction?.ok && hasSemanticMetadata ? (
        <section aria-labelledby="semantic-filters-heading" style={{ display: "grid", gap: 16 }}>
          <div style={{ alignItems: "start", display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between" }}>
            <div style={{ maxWidth: 720 }}>
              <h2 id="semantic-filters-heading">Semantic filters</h2>
              <p>
                Review what the extractor classified before reading. Overrides change only the reading projection; the original regions, roles, confidence, and evidence remain available.
              </p>
            </div>
            <button type="button" disabled={!hasSemanticOverrides} onClick={resetSemanticFilters}>
              Reset filters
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
            <table style={{ borderCollapse: "collapse", minWidth: 640, width: "100%" }}>
              <thead>
                <tr>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Role</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Detected</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Extraction default</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Reading now</th>
                  <th scope="col" style={{ padding: 8, textAlign: "left" }}>Policy</th>
                </tr>
              </thead>
              <tbody>
                {semanticStats.filter((stats) => stats.regionCount > 0).map((stats) => (
                  <tr key={stats.role} style={{ borderTop: "1px solid currentColor" }}>
                    <th scope="row" style={{ padding: 8, textAlign: "left" }}>{semanticLabel(stats.role)}</th>
                    <td style={{ padding: 8 }}>{stats.regionCount}</td>
                    <td style={{ padding: 8 }}>{`${stats.defaultIncludedCount} included`}</td>
                    <td style={{ padding: 8 }}>{`${stats.effectiveIncludedCount} included`}</td>
                    <td style={{ padding: 8 }}>
                      <select
                        aria-label={`${semanticLabel(stats.role)} policy`}
                        value={semanticRoleModes[stats.role] ?? "default"}
                        onChange={(event) => updateSemanticRole(stats.role, event.target.value as SemanticFilterMode)}
                      >
                        <option value="default">Use extraction default</option>
                        <option value="include">Include all</option>
                        <option value="exclude">Exclude all</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {reviewRegions.length > 0 ? (
            <details>
              <summary>Review classified regions ({reviewRegions.length})</summary>
              <p>Individual choices override the role policy, so one misclassified line can be corrected without changing every footer, header, footnote, or sidebar.</p>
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
                        {region.confidence === null ? null : <span>{`${region.confidence}% role confidence`}</span>}
                        {overridden ? (
                          <button type="button" onClick={() => clearSemanticRegion(key)}>
                            Use role policy
                          </button>
                        ) : null}
                      </div>
                      <div>{region.text}</div>
                      {region.evidence.length > 0 ? (
                        <small>{`Evidence: ${region.evidence.map(semanticLabel).join(", ")}`}</small>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}
    </main>
  );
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
