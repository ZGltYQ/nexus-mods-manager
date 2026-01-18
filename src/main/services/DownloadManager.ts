import * as fs from "node:fs";
import * as path from "node:path";
import * as https from "node:https";
import * as http from "node:http";
import { v4 as uuidv4 } from "uuid";
import { BrowserWindow } from "electron";
import { getDatabase } from "../database";
import { getAppPaths } from "../utils/paths";
import { logger } from "../utils/logger";
import { installManager } from "./InstallManager";
import type {
  Download,
  DownloadProgress,
  DownloadRequest,
} from "@shared/types";

interface DownloadTask {
  id: string;
  request: DownloadRequest & { url: string };
  abortController: AbortController;
  bytesDownloaded: number;
  totalBytes: number;
}

class DownloadManager {
  private activeDownloads: Map<string, DownloadTask> = new Map();
  private queue: string[] = [];
  private processingQueue = false; // Prevent concurrent queue processing

  /**
   * Get max concurrent downloads from settings
   */
  private getMaxConcurrent(): number {
    const db = getDatabase();
    const row = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("maxConcurrentDownloads") as { value: string } | undefined;
    if (row) {
      try {
        return JSON.parse(row.value) as number;
      } catch {
        return 3;
      }
    }
    return 3; // Default
  }

  /**
   * Add a download to the queue
   */
  async addToQueue(
    request: DownloadRequest & { url: string },
  ): Promise<string> {
    const db = getDatabase();
    const downloadId = uuidv4();

    // Save to database (including collection info, version, and author)
    db.prepare(
      `
      INSERT INTO downloads (id, game_id, nexus_mod_id, nexus_file_id, mod_name, file_name, file_size, url, status, bytes_downloaded, added_at, collection_id, collection_slug, collection_name, version, author)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      downloadId,
      request.gameId,
      request.nexusModId,
      request.nexusFileId,
      request.modName,
      request.fileName,
      request.fileSize || 0,
      request.url,
      Date.now(),
      request.collectionId || null,
      request.collectionSlug || null,
      request.collectionName || null,
      request.version || null,
      request.author || null,
    );

    logger.info("Download added to queue", {
      downloadId,
      modName: request.modName,
      collectionSlug: request.collectionSlug,
    });

    // Add to queue and try to start
    this.queue.push(downloadId);
    this.processQueue();

    return downloadId;
  }

  /**
   * Pause a download
   */
  pauseDownload(downloadId: string): void {
    const task = this.activeDownloads.get(downloadId);
    if (task) {
      task.abortController.abort();
      this.activeDownloads.delete(downloadId);

      const db = getDatabase();
      db.prepare("UPDATE downloads SET status = 'paused' WHERE id = ?").run(
        downloadId,
      );

      logger.info("Download paused", { downloadId });
    }
  }

  /**
   * Resume a paused download
   */
  resumeDownload(downloadId: string): void {
    const db = getDatabase();
    const download = db
      .prepare("SELECT * FROM downloads WHERE id = ?")
      .get(downloadId) as Download | undefined;

    if (download && download.status === "paused") {
      db.prepare("UPDATE downloads SET status = 'queued' WHERE id = ?").run(
        downloadId,
      );
      this.queue.push(downloadId);
      this.processQueue();

      logger.info("Download resumed", { downloadId });
    }
  }

  /**
   * Cancel and remove a download
   */
  cancelDownload(downloadId: string): void {
    // Stop if active
    const task = this.activeDownloads.get(downloadId);
    if (task) {
      task.abortController.abort();
      this.activeDownloads.delete(downloadId);
    }

    // Remove from queue
    this.queue = this.queue.filter((id) => id !== downloadId);

    // Delete temp file
    const db = getDatabase();
    const download = db
      .prepare("SELECT temp_path FROM downloads WHERE id = ?")
      .get(downloadId) as { temp_path: string } | undefined;
    if (download?.temp_path) {
      try {
        fs.unlinkSync(download.temp_path);
      } catch {
        // Ignore
      }
    }

    // Delete from database
    db.prepare("DELETE FROM downloads WHERE id = ?").run(downloadId);

    logger.info("Download cancelled", { downloadId });
  }

  /**
   * Get all downloads
   */
  getQueue(): Download[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        "SELECT * FROM downloads WHERE status != 'completed' ORDER BY added_at",
      )
      .all() as any[];
    return rows.map(this.rowToDownload);
  }

  /**
   * Get download history
   */
  getHistory(): Download[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        "SELECT * FROM downloads WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 50",
      )
      .all() as any[];
    return rows.map(this.rowToDownload);
  }

  /**
   * Clear all completed downloads from history
   */
  clearCompleted(): void {
    const db = getDatabase();
    db.prepare("DELETE FROM downloads WHERE status = 'completed'").run();
    logger.info("Cleared completed downloads");
  }

  private rowToDownload(row: any): Download {
    return {
      id: row.id,
      gameId: row.game_id,
      nexusModId: row.nexus_mod_id,
      nexusFileId: row.nexus_file_id,
      modName: row.mod_name,
      fileName: row.file_name,
      fileSize: row.file_size,
      version: row.version || undefined,
      author: row.author || undefined,
      url: row.url,
      status: row.status,
      bytesDownloaded: row.bytes_downloaded,
      tempPath: row.temp_path,
      finalPath: row.final_path,
      addedAt: row.added_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message,
    };
  }

  private processQueue(): void {
    // Prevent concurrent queue processing to avoid race conditions
    if (this.processingQueue) {
      return;
    }
    this.processingQueue = true;

    try {
      const maxConcurrent = this.getMaxConcurrent();
      while (
        this.activeDownloads.size < maxConcurrent &&
        this.queue.length > 0
      ) {
        const downloadId = this.queue.shift()!;
        // Mark as active immediately to prevent over-starting
        // The actual task will be set in startDownload
        this.activeDownloads.set(downloadId, null as any);
        this.startDownload(downloadId);
      }
    } finally {
      this.processingQueue = false;
    }
  }

  /**
   * Validate that a download URL is from a trusted Nexus Mods CDN
   */
  private validateDownloadUrl(url: string): void {
    const trustedDomains = [
      "nexusmods.com",
      "nexus-cdn.com",
      "staticdelivery.nexusmods.com",
      "cf-files.nexusmods.com",
      "paris.nexus-cdn.com",
      "london.nexus-cdn.com",
      "amsterdam.nexus-cdn.com",
      "chicago.nexus-cdn.com",
      "la.nexus-cdn.com",
      "singapore.nexus-cdn.com",
    ];

    try {
      const parsed = new URL(url);
      if (!["https:", "http:"].includes(parsed.protocol)) {
        throw new Error("Only HTTP/HTTPS downloads are allowed");
      }
      const hostname = parsed.hostname.toLowerCase();
      const isTrusted = trustedDomains.some(
        (domain) => hostname === domain || hostname.endsWith("." + domain),
      );
      if (!isTrusted) {
        throw new Error(
          `Download URL not from trusted Nexus Mods CDN: ${hostname}`,
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("trusted")) {
        throw error;
      }
      throw new Error(`Invalid download URL: ${url}`);
    }
  }

  private async startDownload(downloadId: string): Promise<void> {
    const db = getDatabase();
    const download = db
      .prepare("SELECT * FROM downloads WHERE id = ?")
      .get(downloadId) as any;

    if (!download || download.status === "completed") {
      return;
    }

    // Validate URL before downloading
    try {
      this.validateDownloadUrl(download.url);
    } catch (error: any) {
      logger.error("Download URL validation failed", {
        downloadId,
        url: download.url,
        error: error.message,
      });
      db.prepare(
        "UPDATE downloads SET status = 'error', error_message = ? WHERE id = ?",
      ).run(error.message, downloadId);
      this.sendErrorToRenderer(downloadId, error.message);
      return;
    }

    const paths = getAppPaths();
    const tempPath = path.join(paths.downloads, `${downloadId}.tmp`);
    const finalPath = path.join(paths.downloads, download.file_name);

    // Update status
    db.prepare(
      "UPDATE downloads SET status = 'downloading', temp_path = ? WHERE id = ?",
    ).run(tempPath, downloadId);

    const abortController = new AbortController();
    const task: DownloadTask = {
      id: downloadId,
      request: {
        gameId: download.game_id,
        nexusModId: download.nexus_mod_id,
        nexusFileId: download.nexus_file_id,
        modName: download.mod_name,
        fileName: download.file_name,
        fileSize: download.file_size,
        url: download.url,
        // Include collection info from database
        collectionId: download.collection_id,
        collectionSlug: download.collection_slug,
        collectionName: download.collection_name,
      },
      abortController,
      bytesDownloaded: download.bytes_downloaded || 0,
      totalBytes: download.file_size || 0,
    };

    this.activeDownloads.set(downloadId, task);

    try {
      await this.downloadFile(task, tempPath, finalPath);
    } catch (error: any) {
      if (error.name !== "AbortError") {
        logger.error("Download failed", { downloadId, error: error.message });
        db.prepare(
          "UPDATE downloads SET status = 'error', error_message = ? WHERE id = ?",
        ).run(error.message, downloadId);
        this.sendErrorToRenderer(downloadId, error.message);
      }
      this.activeDownloads.delete(downloadId);
    }

    this.processQueue();
  }

  private downloadFile(
    task: DownloadTask,
    tempPath: string,
    finalPath: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = new URL(task.request.url);
      const protocol = url.protocol === "https:" ? https : http;

      // Resume support - check if temp file exists
      let startByte = 0;
      if (fs.existsSync(tempPath)) {
        const stats = fs.statSync(tempPath);
        startByte = stats.size;
        task.bytesDownloaded = startByte;
      }

      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: "GET",
        headers: startByte > 0 ? { Range: `bytes=${startByte}-` } : {},
      };

      const req = protocol.request(options, (res) => {
        // Handle redirects
        if (
          res.statusCode === 301 ||
          res.statusCode === 302 ||
          res.statusCode === 307
        ) {
          const redirectUrl = res.headers.location;
          if (redirectUrl) {
            task.request.url = redirectUrl;
            this.downloadFile(task, tempPath, finalPath)
              .then(resolve)
              .catch(reject);
            return;
          }
        }

        if (res.statusCode !== 200 && res.statusCode !== 206) {
          reject(new Error(`HTTP ${res.statusCode}: ${res.statusMessage}`));
          return;
        }

        // Get total size
        const contentLength = res.headers["content-length"];
        const contentRange = res.headers["content-range"];

        if (contentRange) {
          const match = contentRange.match(/\/(\d+)/);
          if (match) {
            task.totalBytes = parseInt(match[1], 10);
          }
        } else if (contentLength) {
          task.totalBytes = startByte + parseInt(contentLength, 10);
        }

        // Update file size in database
        const db = getDatabase();
        if (task.totalBytes > 0) {
          db.prepare("UPDATE downloads SET file_size = ? WHERE id = ?").run(
            task.totalBytes,
            task.id,
          );
        }

        const fileStream = fs.createWriteStream(tempPath, {
          flags: startByte > 0 ? "a" : "w",
        });

        let lastProgressUpdate = Date.now();
        const progressInterval = 500; // Update every 500ms

        res.on("data", (chunk: Buffer) => {
          task.bytesDownloaded += chunk.length;

          // Throttle progress updates
          const now = Date.now();
          if (now - lastProgressUpdate >= progressInterval) {
            lastProgressUpdate = now;

            // Update database
            db.prepare(
              "UPDATE downloads SET bytes_downloaded = ? WHERE id = ?",
            ).run(task.bytesDownloaded, task.id);

            // Send progress to renderer
            this.sendProgressToRenderer(task);
          }
        });

        res.pipe(fileStream);

        fileStream.on("finish", () => {
          fileStream.close();

          // Move temp to final
          try {
            // If final file exists, make unique name
            let finalFilePath = finalPath;
            let counter = 1;
            while (fs.existsSync(finalFilePath)) {
              const ext = path.extname(finalPath);
              const base = path.basename(finalPath, ext);
              const dir = path.dirname(finalPath);
              finalFilePath = path.join(dir, `${base} (${counter})${ext}`);
              counter++;
            }

            fs.renameSync(tempPath, finalFilePath);

            // Update database
            db.prepare(
              `
              UPDATE downloads
              SET status = 'completed', final_path = ?, bytes_downloaded = ?, completed_at = ?
              WHERE id = ?
            `,
            ).run(finalFilePath, task.totalBytes, Date.now(), task.id);

            logger.info("Download completed", {
              downloadId: task.id,
              path: finalFilePath,
            });
            this.sendCompleteToRenderer(task.id, finalFilePath);
            this.activeDownloads.delete(task.id);

            // Auto-install the mod
            this.autoInstallMod(
              task.id,
              task.request.gameId,
              finalFilePath,
              task.request.modName,
              task.request.nexusModId,
              task.request.nexusFileId,
              task.request.collectionId,
              task.request.collectionSlug,
              task.request.collectionName,
              task.request.version,
              task.request.author,
            );

            resolve();
          } catch (err) {
            reject(err);
          }
        });

        fileStream.on("error", reject);
      });

      req.on("error", reject);

      // Handle abort
      task.abortController.signal.addEventListener("abort", () => {
        req.destroy();
        reject(new DOMException("Download aborted", "AbortError"));
      });

      req.end();
    });
  }

  private sendProgressToRenderer(task: DownloadTask): void {
    const progress: DownloadProgress = {
      downloadId: task.id,
      bytesDownloaded: task.bytesDownloaded,
      totalBytes: task.totalBytes,
      speed: 0, // TODO: Calculate speed
      eta: 0,
      percentage:
        task.totalBytes > 0
          ? (task.bytesDownloaded / task.totalBytes) * 100
          : 0,
    };

    const windows = BrowserWindow.getAllWindows();
    windows.forEach((window) => {
      window.webContents.send("download:progress", progress);
    });
  }

  private sendCompleteToRenderer(downloadId: string, path: string): void {
    const windows = BrowserWindow.getAllWindows();
    windows.forEach((window) => {
      window.webContents.send("download:complete", { downloadId, path });
    });
  }

  private sendErrorToRenderer(downloadId: string, error: string): void {
    const windows = BrowserWindow.getAllWindows();
    windows.forEach((window) => {
      window.webContents.send("download:error", { downloadId, error });
    });
  }

  private async autoInstallMod(
    downloadId: string,
    gameId: string,
    archivePath: string,
    modName?: string,
    nexusModId?: number,
    nexusFileId?: number,
    collectionId?: number,
    collectionSlug?: string,
    collectionName?: string,
    version?: string,
    author?: string,
  ): Promise<void> {
    try {
      logger.info("Auto-installing mod after download", {
        downloadId,
        gameId,
        archivePath,
        modName,
        nexusModId,
        nexusFileId,
        collectionSlug,
        version,
        author,
      });

      const installedMod = await installManager.installFromFile({
        gameId,
        archivePath,
        modName,
        version,
        author,
        nexusModId,
        nexusFileId,
        collectionId,
        collectionSlug,
        collectionName,
      });

      console.log({ installedMod });

      logger.info("Mod auto-installed successfully", {
        downloadId,
        modId: installedMod.id,
        modName: installedMod.name,
      });

      // Notify renderer that mod was installed
      const windows = BrowserWindow.getAllWindows();
      windows.forEach((window) => {
        window.webContents.send("mod:installed", {
          downloadId,
          mod: installedMod,
        });
      });
    } catch (error) {
      logger.error("Failed to auto-install mod", { downloadId, error });
      // Don't throw - download succeeded, just installation failed
      // Notify renderer about the failure so it can show in the report
      const windows = BrowserWindow.getAllWindows();
      windows.forEach((window) => {
        window.webContents.send("mod:installFailed", {
          downloadId,
          modName: modName || "Unknown mod",
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }
}

export const downloadManager = new DownloadManager();
