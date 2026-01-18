import puppeteer, { Browser, Page } from "puppeteer-core";
import { BrowserWindow } from "electron";
import { logger } from "../utils/logger";
import { parseNxmUrl } from "./NxmProtocolHandler";
import { getDatabase } from "../database";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";

// Helper for delays (waitForTimeout is deprecated)
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Find Chrome/Chromium executable
function findChromePath(): string {
  const paths = [
    // Linux
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    // Flatpak
    "/var/lib/flatpak/exports/bin/com.google.Chrome",
    // Common locations
    "/opt/google/chrome/chrome",
  ];

  for (const p of paths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  throw new Error(
    "Chrome/Chromium not found. Please install Chrome or Chromium.",
  );
}

// Find Chrome user data directory
function findChromeUserDataDir(): string | null {
  const homeDir = os.homedir();
  const possiblePaths = [
    // Linux Chrome
    path.join(homeDir, ".config", "google-chrome"),
    // Linux Chromium
    path.join(homeDir, ".config", "chromium"),
    // Snap Chrome
    path.join(homeDir, "snap", "chromium", "common", "chromium"),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  return null;
}

class CollectionAutomation {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private isRunning = false;
  private shouldStop = false;
  // Store current collection info for tagging downloads
  private currentCollectionInfo: {
    id: number;
    slug: string;
    name: string;
  } | null = null;

  /**
   * Check if a mod is already installed for a game
   * @param nexusGameId - The Nexus game ID (e.g., "skyrimspecialedition")
   * @param nexusModId - The Nexus mod ID
   * @returns The existing mod ID if installed, null otherwise
   */
  private getExistingModId(
    nexusGameId: string,
    nexusModId: number,
  ): string | null {
    try {
      const db = getDatabase();

      // First, look up the internal game ID from the Nexus game ID
      const game = db
        .prepare("SELECT id FROM games WHERE nexus_game_id = ?")
        .get(nexusGameId) as { id: string } | undefined;

      if (!game) {
        logger.warn("Game not found for Nexus game ID", { nexusGameId });
        return null;
      }

      // Now check if the mod is already installed using the internal game ID
      const existing = db
        .prepare("SELECT id FROM mods WHERE game_id = ? AND nexus_mod_id = ?")
        .get(game.id, nexusModId) as { id: string } | undefined;

      return existing?.id || null;
    } catch (error) {
      logger.warn("Error checking if mod is installed", {
        nexusGameId,
        nexusModId,
        error,
      });
      return null;
    }
  }

  /**
   * Add an existing mod to the current collection (junction table)
   * Uses INSERT OR IGNORE so duplicate entries are silently skipped
   */
  private addModToCollection(modId: string): void {
    if (!this.currentCollectionInfo) return;

    try {
      const db = getDatabase();
      db.prepare(
        `
        INSERT OR IGNORE INTO mod_collections (mod_id, collection_id, collection_slug, collection_name)
        VALUES (?, ?, ?, ?)
      `,
      ).run(
        modId,
        this.currentCollectionInfo.id,
        this.currentCollectionInfo.slug,
        this.currentCollectionInfo.name,
      );
      logger.info("Added existing mod to collection", {
        modId,
        collectionSlug: this.currentCollectionInfo.slug,
      });
    } catch (error) {
      logger.warn("Failed to add mod to collection", { modId, error });
    }
  }

  /**
   * Start automated collection download
   * Uses search-based approach: search for each mod by name, click the card, then download
   */
  async startCollectionDownload(
    gameId: string,
    collectionSlug: string,
    onProgress: (current: number, total: number, modName: string) => void,
    onComplete: () => void,
    onError: (error: string) => void,
  ): Promise<void> {
    if (this.isRunning) {
      onError("Automation already running");
      return;
    }

    this.isRunning = true;
    this.shouldStop = false;

    try {
      logger.info("Starting collection automation", { gameId, collectionSlug });

      // First, get the collection info via API to get mod list
      const { collectionService } = await import("./CollectionService");
      const collectionInfo =
        await collectionService.getCollectionInfo(collectionSlug);

      if (!collectionInfo.mods || collectionInfo.mods.length === 0) {
        throw new Error("No mods found in collection");
      }

      logger.info("Got collection info", {
        name: collectionInfo.name,
        modCount: collectionInfo.mods.length,
      });

      // Store collection info for tagging downloads
      this.currentCollectionInfo = {
        id: collectionInfo.id,
        slug: collectionInfo.slug,
        name: collectionInfo.name,
      };

      // Check if we have user's Chrome profile
      const userDataDir = findChromeUserDataDir();

      // Launch browser with user's existing Chrome profile
      const chromePath = findChromePath();
      logger.info("Using Chrome at", { path: chromePath, userDataDir });

      const launchArgs = [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-blink-features=AutomationControlled",
      ];

      if (userDataDir) {
        launchArgs.push(`--user-data-dir=${userDataDir}`);
        launchArgs.push("--profile-directory=Default");
        logger.info("Using existing Chrome profile for authentication");
      }

      this.browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: false,
        defaultViewport: null,
        args: launchArgs,
      });

      this.page = await this.browser.newPage();

      // Hide webdriver property to avoid detection
      await this.page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      });

      const totalMods = collectionInfo.mods.length;

      // For each mod in the collection, search and download
      for (let i = 0; i < totalMods; i++) {
        if (this.shouldStop) {
          logger.info("Automation stopped by user");
          break;
        }

        const mod = collectionInfo.mods[i];
        const modName = mod.modName || `Mod ${mod.modId}`;

        // Check if mod is already installed - skip if so, but update collection info
        const existingModId = this.getExistingModId(gameId, mod.modId);
        if (existingModId) {
          logger.info("Skipping already installed mod", {
            modName,
            modId: mod.modId,
          });
          // Update the existing mod's collection info so it shows in the collection tab
          this.addModToCollection(existingModId);
          onProgress(i + 1, totalMods, `${modName} (already installed)`);
          continue;
        }

        onProgress(i + 1, totalMods, modName);
        logger.info("Processing mod", {
          index: i + 1,
          total: totalMods,
          modName,
          modId: mod.modId,
        });

        try {
          // Navigate directly to the mod's files page using modId
          const modFilesUrl = `https://www.nexusmods.com/${gameId}/mods/${mod.modId}?tab=files&file_id=${mod.fileId}&nmm=1`;
          logger.info("Navigating to mod files page", { url: modFilesUrl });

          await this.page.goto(modFilesUrl, {
            waitUntil: "networkidle2",
            timeout: 60000,
          });
          await delay(2000);

          // Check for and close "Additional files required" modal if present
          await this.closeRequirementsModal();

          // Look for "Mod Manager Download" button and click it
          const clicked = await this.clickModManagerDownload();

          if (clicked) {
            logger.info("Clicked download button for mod", { modName });
            // Wait for download options to appear
            await delay(2000);

            // Click "Slow Download" button to trigger NXM link
            const slowDownloadClicked = await this.clickSlowDownload();
            if (slowDownloadClicked) {
              logger.info("Clicked slow download for mod", { modName });
              // Wait 5 seconds for NXM protocol handler modal to appear
              await delay(5000);

              // Handle the browser's "Open Nexus Mods Manager" dialog by clicking it
              await this.handleNxmProtocolDialog();
            } else {
              logger.warn("Could not find slow download button", { modName });
            }
          } else {
            // If no "Mod Manager Download" button found, the page might already show download options
            // Try clicking slow download directly
            logger.info(
              "No mod manager button found, trying slow download directly",
              { modName },
            );
            await delay(1000);
            const slowDownloadClicked = await this.clickSlowDownload();
            if (slowDownloadClicked) {
              logger.info("Clicked slow download for mod", { modName });
              await delay(5000);
              await this.handleNxmProtocolDialog();
            } else {
              logger.warn("Could not find any download button for mod", {
                modName,
                modId: mod.modId,
              });
            }
          }
        } catch (modError: any) {
          logger.warn("Failed to process mod", {
            modName,
            modId: mod.modId,
            error: modError.message,
          });
        }

        // Delay between mods to avoid rate limiting
        if (i < totalMods - 1) {
          await delay(2000);
        }
      }

      onComplete();
    } catch (error: any) {
      logger.error("Collection automation failed", { error: error.message });
      onError(error.message);
    } finally {
      await this.cleanup();
    }
  }

  /**
   * Close the "Additional files required" modal if it appears
   * This modal pops up when a mod has dependencies
   */
  private async closeRequirementsModal(): Promise<void> {
    if (!this.page) return;

    try {
      // Check if the requirements modal is present by looking for the modal or its title
      const modalPresent = await this.page.evaluate(() => {
        // Check for modal container classes
        const modal = document.querySelector(
          ".popup-mod-requirements, .widget-mod-requirements, .modal-content, .mfp-content",
        );
        if (modal) return true;

        // Also check for "Additional files required" text anywhere on the page
        const pageText = document.body.innerText;
        return pageText.includes("Additional files required");
      });

      if (modalPresent) {
        logger.info('Found "Additional files required" modal, closing it');

        // Try to click the close button
        const closed = await this.page.evaluate(() => {
          // Try multiple selectors for the close button
          const closeSelectors = [
            ".popup-mod-requirements .mfp-close",
            ".widget-mod-requirements .mfp-close",
            '.popup-mod-requirements button[type="button"]',
            "button.mfp-close",
            ".mfp-close",
            ".btn-close",
            ".close-button",
            ".modal-close",
            '[data-dismiss="modal"]',
            ".mfp-wrap .mfp-close",
            // Red X button in top-right corner
            "button.close",
            ".close",
          ];

          for (const selector of closeSelectors) {
            const closeBtn = document.querySelector(selector) as HTMLElement;
            if (closeBtn) {
              closeBtn.click();
              return true;
            }
          }

          // Try to find close button by looking for X character or close text
          const allElements = document.querySelectorAll("button, a, span, div");
          for (const el of allElements) {
            const text = el.textContent?.trim();
            const isCloseButton =
              text === "×" ||
              text === "X" ||
              text === "x" ||
              text === "✕" ||
              text === "✖" ||
              text?.toLowerCase() === "close";

            if (isCloseButton && el instanceof HTMLElement) {
              el.click();
              return true;
            }
          }

          // Try to find by aria-label
          const ariaClose = document.querySelector(
            '[aria-label="Close"], [aria-label="close"]',
          ) as HTMLElement;
          if (ariaClose) {
            ariaClose.click();
            return true;
          }

          return false;
        });

        if (closed) {
          logger.info("Closed requirements modal");
          await delay(500); // Wait for modal to close
        } else {
          // Try clicking outside the modal to close it
          await this.page.keyboard.press("Escape");
          logger.info("Pressed Escape to close modal");
          await delay(500);
        }
      }
    } catch (err: any) {
      logger.warn("Error handling requirements modal", { error: err.message });
    }
  }

  /**
   * Click the "Mod Manager Download" button on a mod's files page
   */
  private async clickModManagerDownload(): Promise<boolean> {
    if (!this.page) return false;

    // Wait a bit for page to fully load
    await delay(1000);

    // Try CSS selectors first
    for (const selector of ['a[href*="nmm=1"]', "#slowDownloadButton"]) {
      try {
        const button = await this.page.$(selector);
        if (button) {
          const isVisible = await button.evaluate((el: Element) => {
            const style = window.getComputedStyle(el);
            return style.display !== "none" && style.visibility !== "hidden";
          });
          if (isVisible) {
            logger.info("Found download button with selector", { selector });
            await button.click();
            return true;
          }
        }
      } catch {
        // Try next
      }
    }

    // Fallback: find by text content
    const allButtons = await this.page.$$('button, a, [role="button"]');
    for (const btn of allButtons) {
      try {
        const info = await btn.evaluate((el: Element) => ({
          text: el.textContent?.toLowerCase() || "",
          visible: (el as HTMLElement).offsetParent !== null,
        }));

        if (info.visible && info.text.includes("mod manager download")) {
          logger.info("Found mod manager download button by text");
          await btn.click();
          return true;
        }
      } catch {
        // Continue
      }
    }

    // Try clicking any visible download button
    for (const btn of allButtons) {
      try {
        const info = await btn.evaluate((el: Element) => ({
          text: el.textContent?.toLowerCase() || "",
          visible: (el as HTMLElement).offsetParent !== null,
          href: el.getAttribute("href") || "",
        }));

        const isDownload =
          info.text.includes("download") || info.href.includes("nmm=1");
        const isExcluded =
          info.text.includes("requirement") || info.text.includes("manual");

        if (info.visible && isDownload && !isExcluded) {
          logger.info("Found download button", {
            text: info.text.substring(0, 40),
          });
          await btn.click();
          return true;
        }
      } catch {
        // Continue
      }
    }

    return false;
  }

  /**
   * Click the "Slow Download" button on the download page
   * This triggers the actual NXM link for non-premium users
   */
  private async clickSlowDownload(): Promise<boolean> {
    if (!this.page) return false;

    logger.info("Looking for slow download button");

    // Method 1: Try XPath selector (most reliable based on page structure)
    try {
      // Wait for the mod-file-download component to be present
      await this.page.waitForSelector("mod-file-download", { timeout: 10000 });
      logger.info("Found mod-file-download component");

      // Try to click the slow download button using JavaScript inside the page
      const clicked = await this.page.evaluate(() => {
        // Look for the mod-file-download custom element
        const modFileDownload = document.querySelector("mod-file-download");
        if (!modFileDownload) {
          console.log("mod-file-download not found");
          return false;
        }

        // The button might be in shadow DOM or regular DOM
        // First try shadow DOM
        if (modFileDownload.shadowRoot) {
          const buttons = modFileDownload.shadowRoot.querySelectorAll("button");
          for (const btn of buttons) {
            const text = btn.textContent?.trim().toLowerCase();
            if (text === "slow download") {
              (btn as HTMLElement).click();
              return true;
            }
          }
        }

        // Try regular DOM inside the component
        const buttons = modFileDownload.querySelectorAll("button");
        for (const btn of buttons) {
          const text = btn.textContent?.trim().toLowerCase();
          if (text === "slow download") {
            (btn as HTMLElement).click();
            return true;
          }
        }

        // Try looking at all buttons on the page
        const allButtons = document.querySelectorAll("button");
        for (const btn of allButtons) {
          const text = btn.textContent?.trim().toLowerCase();
          if (text === "slow download") {
            (btn as HTMLElement).click();
            return true;
          }
        }

        return false;
      });

      if (clicked) {
        logger.info("Clicked slow download button via page.evaluate");
        return true;
      }
    } catch (err: any) {
      logger.warn("XPath/component approach failed", { error: err.message });
    }

    // Method 2: Try direct CSS selectors for the button
    const selectors = [
      "mod-file-download button",
      'button:has(span:contains("Slow download"))',
      ".nxm-button",
      'button[class*="button"]',
    ];

    for (const selector of selectors) {
      try {
        const buttons = await this.page.$$(selector);
        for (const btn of buttons) {
          const text = await btn.evaluate(
            (el: Element) => el.textContent?.trim().toLowerCase() || "",
          );
          if (text === "slow download") {
            logger.info("Found slow download button with selector", {
              selector,
            });
            await btn.click();
            return true;
          }
        }
      } catch {
        // Try next selector
      }
    }

    // Method 3: Find all buttons and click the one with "Slow download" text
    try {
      const allButtons = await this.page.$$("button");
      logger.info("Total buttons on page", { count: allButtons.length });

      for (const btn of allButtons) {
        const info = await btn.evaluate((e: Element) => ({
          text: e.textContent?.trim() || "",
          visible: (e as HTMLElement).offsetParent !== null,
          rect: (e as HTMLElement).getBoundingClientRect(),
        }));

        if (info.text.toLowerCase() === "slow download" && info.visible) {
          logger.info("Found slow download button by text search", {
            text: info.text,
          });
          await btn.click();
          return true;
        }
      }
    } catch (err: any) {
      logger.warn("Button text search failed", { error: err.message });
    }

    // Method 4: Use keyboard navigation - press Tab to focus and Enter to click
    try {
      // Click somewhere on the page first to ensure focus
      await this.page.click("body");
      await delay(500);

      // Try using page.evaluate to find and click by coordinates
      const clicked = await this.page.evaluate(() => {
        // Find any element with "Slow download" text
        const walker = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_TEXT,
          null,
        );
        let node;
        while ((node = walker.nextNode())) {
          if (node.textContent?.trim().toLowerCase() === "slow download") {
            const parent = node.parentElement;
            if (
              parent &&
              (parent.tagName === "BUTTON" || parent.closest("button"))
            ) {
              const button =
                parent.tagName === "BUTTON" ? parent : parent.closest("button");
              if (button) {
                (button as HTMLElement).click();
                return true;
              }
            }
          }
        }
        return false;
      });

      if (clicked) {
        logger.info("Clicked slow download via text walker");
        return true;
      }
    } catch (err: any) {
      logger.warn("Text walker approach failed", { error: err.message });
    }

    // Method 5: Last resort - look for nxm:// links
    try {
      const allLinks = await this.page.$$("a");
      for (const el of allLinks) {
        const href = await el.evaluate(
          (e: Element) => e.getAttribute("href") || "",
        );
        if (href.startsWith("nxm://")) {
          logger.info("Found NXM protocol link", {
            href: href.substring(0, 60),
          });
          await el.click();
          return true;
        }
      }
    } catch {
      // Continue
    }

    logger.warn("Could not find slow download button");
    return false;
  }

  /**
   * Handle the "Your download has started" page
   * Extract the nxm:// URL and send it directly to the app (since Puppeteer can't handle protocol dialogs)
   */
  private async handleNxmProtocolDialog(): Promise<void> {
    if (!this.page) return;

    logger.info("Looking for NXM link to extract...");

    // Wait for the "Your download has started" text to appear
    try {
      await this.page.waitForFunction(
        () =>
          document.body.innerText.includes("Your download has started") ||
          document.body.innerText.includes("click here"),
        { timeout: 10000 },
      );
      logger.info('Found "Your download has started" page');
    } catch {
      logger.warn("Did not find download started page, trying anyway");
    }

    // Extra delay for page to fully render
    await delay(1000);

    // Extract the nxm:// URL from the page
    let nxmUrl: string | null = null;

    try {
      nxmUrl = await this.page.evaluate(() => {
        // Look for nxm:// links
        const links = document.querySelectorAll("a");
        for (const link of links) {
          const href = link.getAttribute("href") || "";
          if (href.startsWith("nxm://")) {
            return href;
          }
        }

        // Also check "click here" link - it might have an nxm:// href or data attribute
        for (const link of links) {
          const text = link.textContent?.trim().toLowerCase();
          if (text === "click here") {
            const href = link.getAttribute("href") || "";
            if (href.startsWith("nxm://")) {
              return href;
            }
            // Sometimes the link might be a regular URL that triggers nxm
            // In that case, we need to look elsewhere
            const dataHref = link.getAttribute("data-href") || "";
            if (dataHref.startsWith("nxm://")) {
              return dataHref;
            }
          }
        }

        // Check for nxm URL in any script tags or data attributes
        const scripts = document.querySelectorAll("script");
        for (const script of scripts) {
          const content = script.textContent || "";
          const match = content.match(/nxm:\/\/[^"'\s]+/);
          if (match) {
            return match[0];
          }
        }

        // Check meta tags
        const metaTags = document.querySelectorAll("meta");
        for (const meta of metaTags) {
          const content = meta.getAttribute("content") || "";
          if (content.startsWith("nxm://")) {
            return content;
          }
        }

        return null;
      });
    } catch (err: any) {
      logger.warn("Failed to extract NXM URL via evaluate", {
        error: err.message,
      });
    }

    // If "click here" leads to a regular URL, we need to follow it to get the nxm:// link
    if (!nxmUrl) {
      try {
        const clickHereHref = await this.page.evaluate(() => {
          const links = document.querySelectorAll("a");
          for (const link of links) {
            const text = link.textContent?.trim().toLowerCase();
            if (text === "click here") {
              return link.getAttribute("href") || "";
            }
          }
          return null;
        });

        if (clickHereHref && clickHereHref.startsWith("http")) {
          logger.info('Following "click here" HTTP link to find NXM URL', {
            href: clickHereHref.substring(0, 80),
          });

          // Navigate to the link
          await this.page.goto(clickHereHref, {
            waitUntil: "networkidle2",
            timeout: 30000,
          });
          await delay(2000);

          // Now look for nxm:// URL on this new page
          nxmUrl = await this.page.evaluate(() => {
            const links = document.querySelectorAll("a");
            for (const link of links) {
              const href = link.getAttribute("href") || "";
              if (href.startsWith("nxm://")) {
                return href;
              }
            }
            return null;
          });
        }
      } catch (err: any) {
        logger.warn("Failed to follow click here link", { error: err.message });
      }
    }

    if (nxmUrl) {
      logger.info("Extracted NXM URL", { url: nxmUrl.substring(0, 100) });

      // Parse the NXM URL and send it to the app
      const nxmLink = parseNxmUrl(nxmUrl);
      if (nxmLink) {
        logger.info("Parsed NXM link", {
          type: nxmLink.type,
          gameId: nxmLink.gameId,
        });

        // Send to all windows (main window will handle it)
        // Include collection info if we're running automation
        const windows = BrowserWindow.getAllWindows();
        windows.forEach((window) => {
          window.webContents.send(
            "nxm:received",
            nxmLink,
            this.currentCollectionInfo,
          );
        });

        logger.info("Sent NXM link to app", {
          collectionSlug: this.currentCollectionInfo?.slug,
        });
      } else {
        logger.warn("Failed to parse NXM URL", { url: nxmUrl });
      }
    } else {
      logger.warn("Could not find NXM URL on page");
    }
  }

  /**
   * Stop the automation
   */
  stop(): void {
    this.shouldStop = true;
    logger.info("Stopping collection automation");
  }

  /**
   * Check if automation is running
   */
  isAutomationRunning(): boolean {
    return this.isRunning;
  }

  /**
   * Cleanup resources
   */
  private async cleanup(): Promise<void> {
    this.isRunning = false;
    this.currentCollectionInfo = null;

    if (this.browser) {
      try {
        await this.browser.close();
      } catch {
        // Ignore cleanup errors
      }
      this.browser = null;
      this.page = null;
    }
  }

  /**
   * Get current collection info (for NXM handler to use)
   */
  getCurrentCollectionInfo(): {
    id: number;
    slug: string;
    name: string;
  } | null {
    return this.currentCollectionInfo;
  }
}

export const collectionAutomation = new CollectionAutomation();
