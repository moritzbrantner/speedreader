import { expect, test } from "@playwright/test";

const extractionPath = "/__mock-pdf-extraction";

test("reads pasted plain text without contacting the extraction service", async ({ page }) => {
  let extractionRequests = 0;
  await page.route(extractionPath, async (route) => {
    extractionRequests += 1;
    await route.abort();
  });

  await page.goto("/");

  const sourceText = page.getByLabel("Source text");
  const reader = page.getByRole("region", { name: "Reader" });
  const currentChunk = reader.getByRole("status");

  await sourceText.fill("Alpha beta gamma delta");
  await expect(currentChunk).toHaveText("Alpha");
  await expect(reader.getByText("Word 1 of 4", { exact: true })).toBeVisible();

  await reader.getByLabel("Speed").fill("60");
  await page.getByRole("heading", { name: "Speedreader" }).click();
  await page.keyboard.press("Space");
  await expect(reader.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(reader.getByRole("button", { name: "Play" })).toBeVisible();

  await reader.getByRole("button", { name: "Next" }).click();
  await expect(currentChunk).toHaveText("beta");
  await page.keyboard.press("ArrowRight");
  await expect(currentChunk).toHaveText("gamma");

  await reader.getByRole("button", { name: "Next" }).click();
  await reader.getByRole("button", { name: "Next" }).click();
  await expect(currentChunk).toHaveText("Finished");
  await expect(reader.getByText("End of the text", { exact: true })).toBeVisible();
  expect(extractionRequests).toBe(0);
});

test("shows the whole reader before the settings and offers one Import action", async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");

    const reader = page.getByRole("region", { name: "Reader" });
    await expect(page.getByRole("button", { name: "Import", exact: true })).toBeInViewport();
    await expect(reader.getByRole("button", { name: "Play" })).toBeInViewport();
    await expect(page.getByLabel("Or choose a PDF")).toHaveCount(0);

    const focusBox = await reader.getByTestId("reader-focus").boundingBox();
    const settingsBox = await reader.getByRole("group", { name: "Reading settings" }).boundingBox();
    if (focusBox === null || settingsBox === null) { throw new Error("The reader is not visible."); }
    expect(Math.abs(focusBox.x + focusBox.width / 2 - viewport.width / 2)).toBeLessThan(24);
    expect(settingsBox.y).toBeGreaterThanOrEqual(focusBox.y + focusBox.height);
  }
});

test("keeps the controls in place while words of different lengths appear", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Source text").fill("a incomprehensibilities b");

  const reader = page.getByRole("region", { name: "Reader" });
  const play = reader.getByRole("button", { name: "Play" });
  const before = await play.boundingBox();
  await reader.getByRole("button", { name: "Next" }).click();
  await expect(reader.getByRole("status")).toHaveText("incomprehensibilities");
  expect((await play.boundingBox())?.y).toBe(before?.y);
});

test("keeps the reading place when the number of words at a time changes", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Source text").fill("one two three four five six seven eight");
  const reader = page.getByRole("region", { name: "Reader" });
  await reader.getByLabel("Position in the text").fill("5");
  await expect(reader.getByRole("status")).toHaveText("six");
  await reader.getByLabel("Words at a time").selectOption("2");
  await expect(reader.getByRole("status")).toHaveText("five six");
  await expect(reader.getByText("Step 3 of 4", { exact: true })).toBeVisible();
});

test("reads the text again from the end and says when there is none", async ({ page }) => {
  await page.goto("/");
  const reader = page.getByRole("region", { name: "Reader" });
  await reader.getByLabel("Speed").fill("60");
  await page.getByLabel("Source text").fill("Alpha beta");
  await reader.getByLabel("Position in the text").fill("2");
  await reader.getByRole("button", { name: "Read again" }).click();
  await expect(reader.getByRole("status")).toHaveText("Alpha");
  await expect(reader.getByRole("button", { name: "Pause" })).toBeVisible();

  await page.getByLabel("Source text").fill("");
  await expect(reader.getByRole("status")).toHaveText("No text to read yet");
  await expect(reader.getByRole("button", { name: "Play" })).toBeDisabled();
});

test("Space activates a focused button instead of starting the reader", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Import", exact: true }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("dialog", { name: "Import" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Import" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
});

test("shows the detected kind before importing and lets the reader correct it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Paste text or a web address").fill("https://news.example/article");
  await expect(dialog.getByLabel("Web page")).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Import web page" })).toBeEnabled();
  await dialog.getByLabel("Text", { exact: true }).check();
  await dialog.getByRole("button", { name: "Import text" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Source text")).toHaveValue("https://news.example/article");
});

test("keeps the dialog open with a readable message when a page cannot be opened", async ({ page }) => {
  await page.route("https://blocked.example/**", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Paste text or a web address").fill("https://blocked.example/article");
  await dialog.getByRole("button", { name: "Import web page" }).click();
  await expect(dialog.getByRole("alert")).toContainText("does not let other sites open this page");
});

test("keeps long unbroken chunks inside the centered reader on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");

  const longChunk = `https://example.com/${"verylongsegment".repeat(16)}`;
  await page.getByLabel("Source text").fill(longChunk);

  const reader = page.getByRole("region", { name: "Reader" });
  const focus = reader.getByTestId("reader-focus");
  const chunk = reader.getByRole("status");
  await expect(chunk).toHaveText(longChunk);

  const focusBox = await focus.boundingBox();
  const chunkBox = await chunk.boundingBox();
  expect(focusBox).not.toBeNull();
  expect(chunkBox).not.toBeNull();
  if (focusBox === null || chunkBox === null) { return; }

  expect(chunkBox.x).toBeGreaterThanOrEqual(focusBox.x - 1);
  expect(chunkBox.x + chunkBox.width).toBeLessThanOrEqual(focusBox.x + focusBox.width + 1);

  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
});

test("feeds a mocked PDF reading document into the reader", async ({ page }) => {
  const extractedText = "Extracted words enter reader";
  await page.route(extractionPath, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        version: 1,
        text: extractedText,
        pages: [
          {
            pageNumber: 1,
            text: extractedText,
            provenance: { source: "fixture" },
          },
        ],
        diagnostics: [],
      }),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.goto("/");

  const extractionRequestPromise = page.waitForRequest(`**${extractionPath}`);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByLabel("Or choose a PDF").setInputFiles({
    buffer: Buffer.from("%PDF-1.7 fixture"),
    mimeType: "application/pdf",
    name: "fixture.pdf",
  });
  await page.getByRole("button", { name: "Import PDF" }).click();

  const extractionRequest = await extractionRequestPromise;
  expect(extractionRequest.method()).toBe("POST");
  expect(await extractionRequest.headerValue("content-type")).toBe("application/pdf");
  expect(extractionRequest.postDataBuffer()).toEqual(Buffer.from("%PDF-1.7 fixture"));

  await expect(page.getByRole("status").filter({ hasText: "Imported fixture.pdf, 1 page." })).toBeVisible();
  await expect(page.getByLabel("Source text")).toHaveValue(extractedText);

  const reader = page.getByRole("region", { name: "Reader" });
  await expect(reader.getByRole("status")).toHaveText("Extracted");
  await expect(reader.getByText("Word 1 of 4", { exact: true })).toBeVisible();
});

test("restores plain-text preferences and progress after a browser restart", async ({ page }) => {
  await page.goto("/");

  const sourceText = page.getByLabel("Source text");
  const reader = page.getByRole("region", { name: "Reader" });
  await sourceText.fill("Durable browser progress works");
  await reader.getByLabel("Speed").fill("420");
  await reader.getByRole("button", { name: "Next" }).click();
  await reader.getByRole("button", { name: "Next" }).click();
  await expect(reader.getByRole("status")).toHaveText("progress");

  await page.reload();

  await expect(sourceText).toHaveValue("Durable browser progress works");
  await expect(reader.getByRole("status")).toHaveText("progress");
  await expect(reader.getByLabel("Speed")).toHaveValue("420");
  await expect(reader.getByText("Word 3 of 4", { exact: true })).toBeVisible();
});


test("extracts the readable article from a pasted webpage URL", async ({ page }) => {
  const articleUrl = "https://news.example/article";
  await page.route(articleUrl, async (route) => {
    await route.fulfill({
      body: [
        "<!doctype html><html><head><title>Readable article</title></head><body>",
        "<header>Site chrome</header><nav>Navigation noise</nav>",
        "<main><article><h1>Readable article</h1>",
        "<p>The first relevant paragraph explains the subject.</p>",
        "<aside>Related-story noise</aside>",
        "<p>The second relevant paragraph finishes it.</p>",
        "</article></main><footer>Footer noise</footer></body></html>",
      ].join(""),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "text/html; charset=utf-8",
      },
      status: 200,
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByLabel("Paste text or a web address").fill(articleUrl);
  await page.getByRole("button", { name: "Import web page" }).click();

  await expect(
    page.getByRole("status").filter({
      hasText: "Imported Readable article from news.example",
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Source text")).toHaveValue(
    "Readable article\nThe first relevant paragraph explains the subject.\nThe second relevant paragraph finishes it.",
  );

  const reader = page.getByRole("region", { name: "Reader" });
  await expect(reader.getByRole("status")).toHaveText("Readable");
});
