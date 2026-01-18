import fs from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { spawn } from "child_process";
import { unpack } from "7zip-min";
import { BrowserWindow } from "electron";
import { getAppPaths } from "../utils/paths";
import { logger } from "../utils/logger";
import { getDatabase } from "../database";
import { getGameMapping } from "@shared/constants/games";
import type {
  InstalledMod,
  ModFile,
  FomodConfig,
  FomodChoice,
  ModCollectionAssociation,
} from "@shared/types";

/**
 * Known FOMOD variant folder patterns for different game versions
 * Maps folder names to game version patterns
 */
interface FomodVariant {
  folder: string;
  gameVersionPattern?: RegExp;
  folderPattern?: RegExp; // Pattern to match folder name dynamically
  priority: number; // Higher = preferred when multiple match
  description: string;
}

const SKYRIM_SE_VARIANTS: FomodVariant[] = [
  // Specific version folder patterns (like hdtSMP uses)
  // V1_6_1170_* patterns - highest priority for latest AE
  {
    folder: "V1_6_1170",
    folderPattern: /^V1_6_1170/i,
    gameVersionPattern: /^1\.6\.1170/,
    priority: 200,
    description: "Skyrim AE 1.6.1170",
  },
  {
    folder: "V1_6_659",
    folderPattern: /^V1_6_659/i,
    gameVersionPattern: /^1\.6\.659/,
    priority: 190,
    description: "Skyrim AE 1.6.659",
  },
  {
    folder: "V1_6_640",
    folderPattern: /^V1_6_640/i,
    gameVersionPattern: /^1\.6\.640/,
    priority: 180,
    description: "Skyrim AE 1.6.640",
  },
  {
    folder: "V1_6_353",
    folderPattern: /^V1_6_353/i,
    gameVersionPattern: /^1\.6\.353/,
    priority: 170,
    description: "Skyrim AE 1.6.353",
  },

  // Generic AE/SE/VR folder patterns
  {
    folder: "AE",
    gameVersionPattern: /^1\.6\.(1[1-9]\d\d|[2-9]\d{3})/,
    priority: 100,
    description: "Skyrim AE 1.6.1100+",
  },
  {
    folder: "AE640",
    gameVersionPattern: /^1\.6\.(6[4-9]\d|[7-9]\d{2}|10\d{2})/,
    priority: 90,
    description: "Skyrim AE 1.6.640-1099",
  },
  {
    folder: "AE353",
    gameVersionPattern: /^1\.6\.(3[5-9]\d|[4-5]\d{2}|6[0-3]\d)/,
    priority: 80,
    description: "Skyrim AE 1.6.353-639",
  },
  {
    folder: "SE",
    folderPattern: /^SE[_-]?/i,
    gameVersionPattern: /^1\.5\./,
    priority: 70,
    description: "Skyrim SE 1.5.x",
  },
  {
    folder: "SSE",
    gameVersionPattern: /^1\.5\./,
    priority: 60,
    description: "Skyrim SE 1.5.x (alternate)",
  },
  {
    folder: "VR",
    folderPattern: /^VR[_-]?/i,
    gameVersionPattern: /^1\.4\./,
    priority: 50,
    description: "Skyrim VR",
  },

  // Platform-specific folders (common in MCM Helper, PapyrusUtil, etc.)
  // SkyrimSE should be selected for Skyrim SE (not VR)
  {
    folder: "SkyrimSE",
    folderPattern: /^SkyrimSE$/i,
    priority: 110,
    description: "Skyrim SE platform files",
  },
  {
    folder: "SkyrimVR",
    folderPattern: /^SkyrimVR$/i,
    gameVersionPattern: /^1\.4\./,
    priority: 45,
    description: "Skyrim VR platform files",
  },
];

const FALLOUT4_VARIANTS: FomodVariant[] = [
  { folder: "F4SE", priority: 100, description: "Fallout 4 Script Extender" },
  {
    folder: "NG",
    gameVersionPattern: /^1\.[1-9]\d\./,
    priority: 90,
    description: "Fallout 4 Next-Gen",
  },
  {
    folder: "OG",
    gameVersionPattern: /^1\.10\./,
    priority: 80,
    description: "Fallout 4 Original",
  },
];

/**
 * Map of Steam AppID to variant configurations
 */
const GAME_VARIANTS: Record<string, FomodVariant[]> = {
  "489830": SKYRIM_SE_VARIANTS, // Skyrim Special Edition
  "377160": FALLOUT4_VARIANTS, // Fallout 4
};

/**
 * FOMOD option categories for automatic selection
 * Each category has mutually exclusive options, and we auto-select the preferred one
 */
interface FomodOptionCategory {
  name: string;
  options: { folder: string; priority: number; description: string }[];
}

const FOMOD_OPTION_CATEGORIES: FomodOptionCategory[] = [
  {
    name: "Plugin Type",
    options: [
      { folder: "ESP", priority: 100, description: "Full plugin (ESP)" },
      { folder: "ESL", priority: 90, description: "Light plugin (ESL)" },
      { folder: "ESM", priority: 80, description: "Master plugin (ESM)" },
    ],
  },
  {
    name: "Script Packaging",
    options: [
      { folder: "BSA", priority: 100, description: "Packed archive (BSA)" },
      { folder: "Loose", priority: 90, description: "Loose script files" },
    ],
  },
];

/**
 * Folders that should be treated as shared content and always merged
 * regardless of variant or option selection
 */
const FOMOD_SHARED_FOLDERS = [
  "data",
  "mcm",
  "required",
  "optional",
  "shared",
  "common",
];

/**
 * Patterns to detect version-specific FOMOD variant folders
 * These match folders like V1_6_1170_NOCUDA_AVX2, SE_CUDA_AVX, etc.
 */
const VERSION_VARIANT_PATTERNS = [
  /^V1_6_\d+/i, // V1_6_1170, V1_6_640, etc.
  /^V1_5_\d+/i, // V1_5_97, etc. (old SE)
  /^V1_4_\d+/i, // V1_4_x (VR)
  /^SE[_-]/i, // SE_, SE- prefixes
  /^SSE[_-]/i, // SSE_, SSE- prefixes
  /^AE[_-]/i, // AE_, AE- prefixes
  /^VR[_-]/i, // VR_, VR- prefixes
  /^NG[_-]/i, // NG_ (Fallout 4 Next-Gen)
  /^OG[_-]/i, // OG_ (Fallout 4 Original)
];

export interface InstallFromFileOptions {
  gameId: string;
  archivePath: string;
  modName?: string;
  version?: string;
  author?: string;
  nexusModId?: number;
  nexusFileId?: number;
  // Collection tracking
  collectionId?: number;
  collectionSlug?: string;
  collectionName?: string;
}

export class InstallManager {
  /**
   * Extract archive using multiple methods with fallbacks:
   *   1. bsdtar/libarchive (best support for RAR5 and most formats on Linux)
   *   2. System 7z
   *   3. Bundled 7zip-min (last resort)
   */
  private async extractArchive(
    archivePath: string,
    destPath: string,
  ): Promise<void> {
    const errors: string[] = [];

    // Try bsdtar first (best RAR5 and general archive support on Linux)
    try {
      await this.tryExtractWithBsdtar(archivePath, destPath);
      return;
    } catch (errBsdtar) {
      const msg =
        errBsdtar instanceof Error ? errBsdtar.message : String(errBsdtar);
      logger.warn("bsdtar failed, trying system 7z", { error: msg });
      errors.push(`bsdtar: ${msg}`);
    }

    // Try system 7z
    try {
      await this.tryExtractWith7z(archivePath, destPath);
      return;
    } catch (err7z) {
      const msg = err7z instanceof Error ? err7z.message : String(err7z);
      logger.warn("System 7z failed, trying bundled 7zip-min", { error: msg });
      errors.push(`7z: ${msg}`);
    }

    // Fall back to bundled 7zip-min
    return new Promise((resolve, reject) => {
      unpack(archivePath, destPath, (unpackErr) => {
        if (unpackErr) {
          errors.push(`7zip-min: ${unpackErr.message}`);
          reject(
            new Error(`All extraction methods failed. ${errors.join(". ")}`),
          );
        } else {
          logger.info("Extracted archive with bundled 7zip-min", {
            archivePath,
          });
          resolve();
        }
      });
    });
  }

  private tryExtractWith7z(
    archivePath: string,
    destPath: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const args = ["x", "-y", `-o${destPath}`, archivePath];
      const proc = spawn("7z", args);

      let stderr = "";
      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      proc.on("error", (err) => {
        reject(new Error(`7z not available: ${err.message}`));
      });

      proc.on("close", (code) => {
        if (code === 0) {
          logger.info("Extracted archive with system 7z", { archivePath });
          resolve();
        } else {
          reject(new Error(stderr || `exit code ${code}`));
        }
      });
    });
  }

  private tryExtractWithBsdtar(
    archivePath: string,
    destPath: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      // bsdtar requires changing to the output directory
      const args = ["-xf", archivePath, "-C", destPath];
      const proc = spawn("bsdtar", args);

      let stderr = "";
      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      proc.on("error", (err) => {
        reject(new Error(`bsdtar not available: ${err.message}`));
      });

      proc.on("close", (code) => {
        if (code === 0) {
          logger.info("Extracted archive with bsdtar", { archivePath });
          resolve();
        } else {
          reject(new Error(stderr || `exit code ${code}`));
        }
      });
    });
  }

  private async getFilesRecursive(
    dir: string,
    baseDir: string,
  ): Promise<ModFile[]> {
    const files: ModFile[] = [];
    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        const subFiles = await this.getFilesRecursive(fullPath, baseDir);
        files.push(...subFiles);
      } else {
        const stat = await fs.stat(fullPath);
        const relativePath = path.relative(baseDir, fullPath);
        files.push({
          id: uuidv4(),
          modId: "", // Will be set later
          relativePath,
          size: stat.size,
        });
      }
    }

    return files;
  }

  /**
   * Validate that all extracted files are within the staging directory
   * to prevent path traversal attacks from malicious archives
   */
  private async validateExtractedFiles(stagingPath: string): Promise<void> {
    const normalizedStagingPath = path.resolve(stagingPath);
    const files = await this.getFilesRecursive(stagingPath, stagingPath);

    for (const file of files) {
      const fullPath = path.resolve(stagingPath, file.relativePath);

      // Check if the resolved path is within the staging directory
      if (
        !fullPath.startsWith(normalizedStagingPath + path.sep) &&
        fullPath !== normalizedStagingPath
      ) {
        logger.error("Path traversal detected in archive", {
          relativePath: file.relativePath,
          fullPath,
          stagingPath: normalizedStagingPath,
        });
        throw new Error(
          `Security error: Archive contains path traversal attempt: ${file.relativePath}`,
        );
      }

      // Check for suspicious path components
      const pathParts = file.relativePath.split(path.sep);
      if (
        pathParts.some(
          (part) =>
            part === ".." || part.startsWith("..") || part.endsWith(".."),
        )
      ) {
        logger.error("Suspicious path component detected", {
          relativePath: file.relativePath,
        });
        throw new Error(
          `Security error: Archive contains suspicious path: ${file.relativePath}`,
        );
      }
    }

    logger.info("Archive contents validated successfully", {
      fileCount: files.length,
    });
  }

  /**
   * Stop patterns for detecting mod root directory (like Vortex)
   * These patterns indicate we've found the "root" of a mod's content
   */
  private static readonly BETHESDA_STOP_PATTERNS = {
    // File extensions that indicate mod root
    fileExtensions: [".esp", ".esm", ".esl", ".bsa", ".ba2"],
    // Top-level directories that indicate mod root (case-insensitive)
    topLevelDirs: [
      "textures",
      "meshes",
      "music",
      "shaders",
      "video",
      "interface",
      "fonts",
      "scripts",
      "facegen",
      "menus",
      "lodsettings",
      "lsdata",
      "sound",
      "strings",
      "trees",
      "asi",
      "tools",
      "calientetools",
      "skse",
      "f4se",
      "obse",
      "nvse",
      "fose",
      "mwse",
      "seq",
      "grass",
      "distantlod",
      "source",
      "dialogueviews",
      "platform",
      "netscriptframework",
      "skyproc patchers",
    ],
    // FOMOD indicator
    fomodDir: "fomod",
  };

  /**
   * Find the mod root directory by detecting stop patterns
   * Returns the path to the mod root, or null if already at root
   */
  private async findModRoot(basePath: string): Promise<string | null> {
    const patterns = InstallManager.BETHESDA_STOP_PATTERNS;

    // Check if current directory already has stop patterns
    const entries = await fs.readdir(basePath, { withFileTypes: true });
    const entryNames = entries.map((e) => e.name.toLowerCase());

    // Check for stop pattern files (.esp, .esm, .bsa, etc.)
    const hasStopFile = entries.some(
      (e) =>
        e.isFile() &&
        patterns.fileExtensions.some((ext) =>
          e.name.toLowerCase().endsWith(ext),
        ),
    );

    // Check for stop pattern directories (textures, meshes, skse, etc.)
    const hasStopDir = entries.some(
      (e) =>
        e.isDirectory() && patterns.topLevelDirs.includes(e.name.toLowerCase()),
    );

    // Check for FOMOD directory
    const hasFomod = entryNames.includes(patterns.fomodDir);

    if (hasStopFile || hasStopDir || hasFomod) {
      // Already at mod root
      return null;
    }

    // Recursively check subdirectories to find mod root
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const subPath = path.join(basePath, entry.name);
      const subEntries = await fs.readdir(subPath, { withFileTypes: true });
      const subNames = subEntries.map((e) => e.name.toLowerCase());

      // Check if this subdirectory is the mod root
      const subHasStopFile = subEntries.some(
        (e) =>
          e.isFile() &&
          patterns.fileExtensions.some((ext) =>
            e.name.toLowerCase().endsWith(ext),
          ),
      );
      const subHasStopDir = subEntries.some(
        (e) =>
          e.isDirectory() &&
          patterns.topLevelDirs.includes(e.name.toLowerCase()),
      );
      const subHasFomod = subNames.includes(patterns.fomodDir);

      if (subHasStopFile || subHasStopDir || subHasFomod) {
        return subPath;
      }

      // Check one more level deep (for structures like ModName/Data/textures/)
      for (const subEntry of subEntries) {
        if (!subEntry.isDirectory()) continue;

        const deepPath = path.join(subPath, subEntry.name);
        const deepEntries = await fs
          .readdir(deepPath, { withFileTypes: true })
          .catch(() => []);

        const deepHasStopFile = deepEntries.some(
          (e) =>
            e.isFile() &&
            patterns.fileExtensions.some((ext) =>
              e.name.toLowerCase().endsWith(ext),
            ),
        );
        const deepHasStopDir = deepEntries.some(
          (e) =>
            e.isDirectory() &&
            patterns.topLevelDirs.includes(e.name.toLowerCase()),
        );

        if (deepHasStopFile || deepHasStopDir) {
          return deepPath;
        }
      }
    }

    return null;
  }

  /**
   * Move all contents from sourceDir to destDir
   */
  private async moveContents(
    sourceDir: string,
    destDir: string,
  ): Promise<void> {
    const entries = await fs.readdir(sourceDir);
    for (const entry of entries) {
      const sourcePath = path.join(sourceDir, entry);
      const destPath = path.join(destDir, entry);

      // If destination exists and is a directory, merge contents
      try {
        const destStat = await fs.stat(destPath);
        if (destStat.isDirectory()) {
          const sourceStat = await fs.stat(sourcePath);
          if (sourceStat.isDirectory()) {
            await this.moveContents(sourcePath, destPath);
            await fs.rmdir(sourcePath).catch(() => {});
            continue;
          }
        }
      } catch {
        // Destination doesn't exist, proceed with rename
      }

      await fs.rename(sourcePath, destPath);
    }
  }

  /**
   * Normalize folder structure for Bethesda games (Skyrim, Fallout, etc.)
   * Handles common mod packaging patterns:
   * - Detect mod root using stop patterns (like Vortex)
   * - `Data/` wrapper → unwrapped to root
   * - `Plugins/` at root with SKSE content → becomes `SKSE/Plugins/`
   * - Loose .dll files at root → moved to `SKSE/Plugins/`
   */
  private async normalizeBethesdaFolders(
    stagingPath: string,
    gameId: string,
  ): Promise<void> {
    // Get game info to check if this is a Bethesda game
    const db = getDatabase();
    const game = db
      .prepare("SELECT steam_app_id FROM games WHERE id = ?")
      .get(gameId) as { steam_app_id: string } | undefined;
    if (!game) return;

    const gameMapping = getGameMapping(game.steam_app_id);
    if (!gameMapping?.pluginExtensions) {
      // Not a Bethesda game with plugin support
      return;
    }

    // First, detect mod root using stop patterns (like Vortex does)
    const modRoot = await this.findModRoot(stagingPath);
    if (modRoot && modRoot !== stagingPath) {
      logger.info("Found mod root via stop patterns", { modRoot, stagingPath });
      // Move all contents from mod root to staging root
      await this.moveContents(modRoot, stagingPath);
      // Clean up empty parent directories
      let currentDir = modRoot;
      while (currentDir !== stagingPath) {
        try {
          await fs.rmdir(currentDir);
        } catch {
          break; // Directory not empty or error
        }
        currentDir = path.dirname(currentDir);
      }
      logger.info("Unwrapped mod to root using stop patterns");
    }

    const entries = await fs.readdir(stagingPath, { withFileTypes: true });
    const entryNames = entries.map((e) => e.name.toLowerCase());

    // Check if there's a Data folder wrapper
    if (
      entries.length === 1 &&
      entries[0].isDirectory() &&
      entries[0].name.toLowerCase() === "data"
    ) {
      const dataPath = path.join(stagingPath, entries[0].name);
      const innerItems = await fs.readdir(dataPath);
      for (const item of innerItems) {
        await fs.rename(
          path.join(dataPath, item),
          path.join(stagingPath, item),
        );
      }
      await fs.rmdir(dataPath);
      logger.info("Unwrapped Data folder from mod");
      // Re-read entries after unwrapping
      return this.normalizeBethesdaFolders(stagingPath, gameId);
    }

    // Check for Plugins/ folder at root that should be SKSE/Plugins/
    const pluginsFolderEntry = entries.find(
      (e) => e.isDirectory() && e.name.toLowerCase() === "plugins",
    );
    if (pluginsFolderEntry && !entryNames.includes("skse")) {
      const pluginsPath = path.join(stagingPath, pluginsFolderEntry.name);
      const pluginContents = await fs.readdir(pluginsPath);

      // Check if it contains SKSE-related files (.dll, .bin, .ini for plugins)
      const hasSKSEContent = pluginContents.some((f) => {
        const lower = f.toLowerCase();
        return (
          lower.endsWith(".dll") ||
          lower.startsWith("versionlib") ||
          lower.endsWith(".bin")
        );
      });

      if (hasSKSEContent) {
        // Move Plugins/ to SKSE/Plugins/
        const sksePath = path.join(stagingPath, "SKSE");
        const newPluginsPath = path.join(sksePath, "Plugins");
        await fs.mkdir(sksePath, { recursive: true });
        await fs.rename(pluginsPath, newPluginsPath);
        logger.info("Normalized Plugins/ to SKSE/Plugins/", { stagingPath });
      }
    }

    // Check for loose .dll files at root that should be in SKSE/Plugins/
    const looseDlls = entries.filter(
      (e) => e.isFile() && e.name.toLowerCase().endsWith(".dll"),
    );

    if (
      looseDlls.length > 0 &&
      !entryNames.includes("skse") &&
      !entryNames.includes("data")
    ) {
      // These might be SKSE plugins - check if they're not obvious game files
      const possibleSKSEPlugins = looseDlls.filter((dll) => {
        const name = dll.name.toLowerCase();
        // Skip obvious non-SKSE files
        return (
          !name.startsWith("bink") &&
          !name.startsWith("steam") &&
          !name.startsWith("x3daudio")
        );
      });

      if (possibleSKSEPlugins.length > 0) {
        const sksePath = path.join(stagingPath, "SKSE", "Plugins");
        await fs.mkdir(sksePath, { recursive: true });

        for (const dll of possibleSKSEPlugins) {
          const oldPath = path.join(stagingPath, dll.name);
          const newPath = path.join(sksePath, dll.name);
          await fs.rename(oldPath, newPath);

          // Also move associated files (.ini, .json, .toml configs)
          const baseName = dll.name.slice(0, -4); // Remove .dll
          for (const entry of entries) {
            if (
              entry.isFile() &&
              entry.name.toLowerCase().startsWith(baseName.toLowerCase())
            ) {
              const ext = path.extname(entry.name).toLowerCase();
              if ([".ini", ".json", ".toml", ".txt", ".pdb"].includes(ext)) {
                const oldConfigPath = path.join(stagingPath, entry.name);
                const newConfigPath = path.join(sksePath, entry.name);
                try {
                  await fs.rename(oldConfigPath, newConfigPath);
                } catch {
                  // File might already be moved
                }
              }
            }
          }
        }
        logger.info("Moved loose DLLs to SKSE/Plugins/", {
          count: possibleSKSEPlugins.length,
        });
      }
    }
  }

  async installFromFile(
    options: InstallFromFileOptions,
  ): Promise<InstalledMod> {
    const {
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
    } = options;
    const modVersion = version || "1.0"; // Use provided version or default
    const modAuthor = author || "Unknown"; // Use provided author or default
    const paths = getAppPaths();

    console.log({ paths });

    // Get game info for FOMOD handling
    const db = getDatabase();
    const game = db
      .prepare("SELECT steam_app_id FROM games WHERE id = ?")
      .get(gameId) as { steam_app_id: string } | undefined;
    const steamAppId = game?.steam_app_id || "";

    // Check if this is an update to an existing mod (same nexusModId)
    let existingModId: string | null = null;
    let existingCollections: Array<{
      collectionId: number;
      collectionSlug: string;
      collectionName: string | null;
    }> = [];

    if (nexusModId) {
      const existingMod = db
        .prepare(
          `
        SELECT id, staging_path FROM mods WHERE game_id = ? AND nexus_mod_id = ?
      `,
        )
        .get(gameId, nexusModId) as
        | { id: string; staging_path: string }
        | undefined;

      if (existingMod) {
        logger.info("Found existing mod with same nexusModId, will update", {
          existingModId: existingMod.id,
          nexusModId,
        });
        existingModId = existingMod.id;

        // Preserve existing collection memberships
        existingCollections = db
          .prepare(
            `
          SELECT collection_id as collectionId, collection_slug as collectionSlug, collection_name as collectionName
          FROM mod_collections WHERE mod_id = ?
        `,
          )
          .all(existingModId) as typeof existingCollections;

        // Remove old staging files
        try {
          await fs.rm(existingMod.staging_path, {
            recursive: true,
            force: true,
          });
        } catch (err) {
          logger.warn("Failed to remove old staging path", {
            path: existingMod.staging_path,
            error: err,
          });
        }

        // Remove old database records (files will be replaced)
        db.prepare("DELETE FROM mod_files WHERE mod_id = ?").run(existingModId);
        db.prepare("DELETE FROM deployed_files WHERE mod_id = ?").run(
          existingModId,
        );
      }
    }

    // Use existing ID for updates, or generate new one
    const modId = existingModId || uuidv4();

    // Create staging directory for this mod
    const stagingPath = path.join(paths.staging, gameId, modId);
    await fs.mkdir(stagingPath, { recursive: true });

    logger.info("Installing mod from file", {
      archivePath,
      stagingPath,
      steamAppId,
      isUpdate: !!existingModId,
    });

    try {
      // Extract the archive
      await this.extractArchive(archivePath, stagingPath);

      // Validate extracted files for path traversal attacks
      await this.validateExtractedFiles(stagingPath);

      // Check if archive extracted to a single folder (common pattern)
      const extractedItems = await fs.readdir(stagingPath);
      if (extractedItems.length === 1) {
        const singleItem = path.join(stagingPath, extractedItems[0]);
        const stat = await fs.stat(singleItem);
        if (stat.isDirectory()) {
          // Move contents up one level
          const innerItems = await fs.readdir(singleItem);
          for (const item of innerItems) {
            await fs.rename(
              path.join(singleItem, item),
              path.join(stagingPath, item),
            );
          }
          await fs.rmdir(singleItem);
        }
      }

      // Handle FOMOD variant folders (SE, AE, AE640, etc.)
      // This auto-selects the correct version based on game executable version
      let fomodConfig: FomodConfig | null = null;
      if (steamAppId) {
        const handledFomod = await this.handleFomodVariants(
          stagingPath,
          gameId,
          steamAppId,
        );
        if (handledFomod) {
          logger.info("FOMOD variants processed successfully");
        } else {
          // If no SE/AE variants, check for numbered FOMOD choice folders
          fomodConfig = await this.detectNumberedFomodChoices(stagingPath);
          if (fomodConfig.hasFomod) {
            logger.info(
              "Detected numbered FOMOD structure, choices need to be applied",
              {
                choiceCount: fomodConfig.choices.length,
              },
            );
            // Don't normalize yet - wait for user to select choices
          }
        }
      }

      // Only normalize if no numbered FOMOD detected (it will be normalized after choices are applied)
      if (!fomodConfig?.hasFomod) {
        // Normalize folder structure for Bethesda games (SKSE plugins, etc.)
        await this.normalizeBethesdaFolders(stagingPath, gameId);
      }

      // Get all files in the mod
      const files = await this.getFilesRecursive(stagingPath, stagingPath);
      files.forEach((f) => (f.modId = modId));

      // Determine mod name from filename if not provided
      const derivedName =
        modName || path.basename(archivePath, path.extname(archivePath));

      const now = new Date().toISOString();
      let loadOrder: number;

      if (existingModId) {
        // Update existing mod entry (preserve load order and enabled state)
        const existingState = db
          .prepare(
            `
          SELECT load_order, enabled FROM mods WHERE id = ?
        `,
          )
          .get(existingModId) as
          | { load_order: number; enabled: number }
          | undefined;

        loadOrder = existingState?.load_order ?? 0;

        db.prepare(
          `
          UPDATE mods SET
            nexus_file_id = ?,
            name = ?,
            version = ?,
            staging_path = ?,
            archive_path = ?,
            updated_at = ?,
            fomod_config = ?
          WHERE id = ?
        `,
        ).run(
          nexusFileId ?? null,
          derivedName,
          modVersion,
          stagingPath,
          archivePath,
          Date.now(),
          fomodConfig ? JSON.stringify(fomodConfig) : null,
          modId,
        );

        logger.info("Updated existing mod", { modId, name: derivedName });

        // Restore existing collection memberships
        for (const col of existingCollections) {
          db.prepare(
            `
            INSERT OR IGNORE INTO mod_collections (mod_id, collection_id, collection_slug, collection_name)
            VALUES (?, ?, ?, ?)
          `,
          ).run(
            modId,
            col.collectionId,
            col.collectionSlug,
            col.collectionName,
          );
        }
      } else {
        // Get current max load order for new mods
        const maxOrderResult = db
          .prepare(
            "SELECT MAX(load_order) as max_order FROM mods WHERE game_id = ?",
          )
          .get(gameId) as { max_order: number | null } | undefined;
        loadOrder = (maxOrderResult?.max_order ?? -1) + 1;

        // Insert new mod into database
        db.prepare(
          `
          INSERT INTO mods (id, game_id, nexus_mod_id, nexus_file_id, name, version, author, staging_path, archive_path, enabled, load_order, installed_at, collection_id, collection_slug, collection_name, fomod_config)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        ).run(
          modId,
          gameId,
          nexusModId ?? null,
          nexusFileId ?? null,
          derivedName,
          modVersion,
          modAuthor,
          stagingPath,
          archivePath,
          1,
          loadOrder,
          now,
          collectionId ?? null,
          collectionSlug ?? null,
          collectionName ?? null,
          fomodConfig ? JSON.stringify(fomodConfig) : null,
        );
      }

      // Insert into mod_collections junction table if part of a collection (for new installs with collection)
      if (collectionSlug && collectionId && !existingModId) {
        db.prepare(
          `
          INSERT OR IGNORE INTO mod_collections (mod_id, collection_id, collection_slug, collection_name)
          VALUES (?, ?, ?, ?)
        `,
        ).run(modId, collectionId, collectionSlug, collectionName ?? null);
      }

      // Insert mod files
      const insertFile = db.prepare(`
        INSERT INTO mod_files (id, mod_id, relative_path, size)
        VALUES (?, ?, ?, ?)
      `);

      db.transaction(() => {
        for (const file of files) {
          insertFile.run(file.id, modId, file.relativePath, file.size);
        }
      })();

      logger.info("Mod installed successfully", {
        modId,
        name: derivedName,
        fileCount: files.length,
        collectionSlug,
        isUpdate: !!existingModId,
      });

      // Emit FOMOD detection event to renderer if FOMOD choices need to be applied
      if (fomodConfig && fomodConfig.hasFomod && !fomodConfig.applied) {
        logger.info("Emitting FOMOD detected event", {
          modId,
          name: derivedName,
        });
        BrowserWindow.getAllWindows().forEach((window) => {
          window.webContents.send("fomod:detected", {
            modId,
            modName: derivedName,
            fomodConfig,
            gameId,
          });
        });
      }

      // Build collections array for return value
      // Include both new collection and any preserved collections
      const collectionsResult: ModCollectionAssociation[] = [];
      if (collectionSlug && collectionId) {
        collectionsResult.push({
          collectionId,
          collectionSlug,
          collectionName: collectionName ?? undefined,
        });
      }
      for (const col of existingCollections) {
        if (
          !collectionsResult.some(
            (c) => c.collectionSlug === col.collectionSlug,
          )
        ) {
          collectionsResult.push({
            collectionId: col.collectionId,
            collectionSlug: col.collectionSlug,
            collectionName: col.collectionName ?? undefined,
          });
        }
      }

      return {
        id: modId,
        gameId,
        nexusModId: nexusModId ?? 0,
        nexusFileId: nexusFileId ?? 0,
        name: derivedName,
        version: modVersion,
        author: modAuthor,
        stagingPath,
        archivePath,
        enabled: true,
        loadOrder,
        installedAt: Date.now(),
        files,
        collections: collectionsResult,
        // Legacy fields
        collectionId,
        collectionSlug,
        collectionName,
      };
    } catch (error) {
      // Cleanup on failure
      try {
        await fs.rm(stagingPath, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
      logger.error("Failed to install mod", { error });
      throw error;
    }
  }

  async uninstallMod(modId: string): Promise<void> {
    const db = getDatabase();

    // Get mod info
    const mod = db.prepare("SELECT * FROM mods WHERE id = ?").get(modId) as
      | Record<string, unknown>
      | undefined;
    if (!mod) {
      throw new Error("Mod not found");
    }

    const stagingPath = mod.staging_path as string;
    const gameId = mod.game_id as string;

    // Get deployed files for this mod and remove them (symlinks or copies)
    const deployedFiles = db
      .prepare("SELECT * FROM deployed_files WHERE mod_id = ?")
      .all(modId) as Record<string, unknown>[];

    // Backup tag used by deployment manager
    const BACKUP_TAG = ".vortex_backup";

    if (deployedFiles.length > 0) {
      logger.info("Removing deployed files for mod", {
        modId,
        count: deployedFiles.length,
      });

      for (const file of deployedFiles) {
        const targetPath = file.target_path as string;
        try {
          const stat = await fs.lstat(targetPath);
          if (stat.isSymbolicLink()) {
            // Remove symlink
            await fs.unlink(targetPath);
            logger.debug("Removed symlink", { targetPath });
          } else if (stat.isFile()) {
            // Remove copied file (this was deployed by us in copy mode)
            await fs.unlink(targetPath);
            logger.debug("Removed copied file", { targetPath });

            // Check if there's a backup to restore
            const backupPath = targetPath + BACKUP_TAG;
            try {
              await fs.access(backupPath);
              await fs.rename(backupPath, targetPath);
              logger.info("Restored backup", { backupPath, targetPath });
            } catch {
              // No backup exists, that's fine
            }
          }
        } catch {
          // File doesn't exist, that's fine
        }
      }

      // Remove deployed_files records for this mod
      db.prepare("DELETE FROM deployed_files WHERE mod_id = ?").run(modId);
    }

    // Remove from database (including junction table)
    db.transaction(() => {
      db.prepare("DELETE FROM mod_collections WHERE mod_id = ?").run(modId);
      db.prepare("DELETE FROM mod_files WHERE mod_id = ?").run(modId);
      db.prepare("DELETE FROM mods WHERE id = ?").run(modId);
    })();

    // Remove staging files
    if (stagingPath) {
      try {
        await fs.rm(stagingPath, { recursive: true, force: true });
      } catch {
        logger.warn("Failed to remove staging files", { stagingPath });
      }
    }

    // Clean up empty directories in game mod folder
    const game = db
      .prepare("SELECT mod_path FROM games WHERE id = ?")
      .get(gameId) as { mod_path: string } | undefined;
    if (game?.mod_path) {
      await this.cleanEmptyDirs(game.mod_path);
    }

    logger.info("Mod uninstalled", { modId });
  }

  private async cleanEmptyDirs(dirPath: string): Promise<void> {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });

      for (const entry of entries) {
        if (entry.isDirectory()) {
          const subPath = path.join(dirPath, entry.name);
          await this.cleanEmptyDirs(subPath);
        }
      }

      // Check if directory is now empty
      const remaining = await fs.readdir(dirPath);
      if (remaining.length === 0) {
        await fs.rmdir(dirPath);
      }
    } catch {
      // Directory doesn't exist or can't be read
    }
  }

  /**
   * Detect if the extracted mod has FOMOD-style variant folders (SE, AE, AE640, etc.)
   * Returns the detected variants and any shared folders (like 'Required')
   */
  private async detectFomodVariants(
    stagingPath: string,
    steamAppId: string,
  ): Promise<{
    hasVariants: boolean;
    variants: string[];
    sharedFolders: string[];
    fomodFolder: string | null;
  }> {
    const entries = await fs.readdir(stagingPath, { withFileTypes: true });
    const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);

    const knownVariants = GAME_VARIANTS[steamAppId] || [];
    const knownVariantNames = knownVariants.map((v) => v.folder.toLowerCase());

    // Check for FOMOD installer folder
    const fomodFolder =
      folders.find((f) => f.toLowerCase() === "fomod") || null;

    // Detect variant folders
    const detectedVariants = folders.filter((f) => {
      const lower = f.toLowerCase();

      // Check known variant names (exact match)
      if (knownVariantNames.includes(lower)) return true;

      // Check common simple patterns
      if (
        lower === "se" ||
        lower === "sse" ||
        lower === "ae" ||
        lower.startsWith("ae") ||
        lower === "vr" ||
        lower === "ng" ||
        lower === "og"
      ) {
        return true;
      }

      // Check version-specific folder patterns (V1_6_1170_*, SE_*, etc.)
      for (const pattern of VERSION_VARIANT_PATTERNS) {
        if (pattern.test(f)) {
          return true;
        }
      }

      // Check known variant folderPatterns
      for (const known of knownVariants) {
        if (known.folderPattern && known.folderPattern.test(f)) {
          return true;
        }
      }

      return false;
    });

    // Get all option category folder names to exclude them from shared folders
    const optionCategoryFolders = new Set(
      FOMOD_OPTION_CATEGORIES.flatMap((c) =>
        c.options.map((o) => o.folder.toLowerCase()),
      ),
    );

    // Detect shared folders using the constant, excluding option category folders
    const sharedFolders = folders.filter((f) => {
      const lower = f.toLowerCase();
      // Must be in shared folders list and NOT an option category
      return (
        FOMOD_SHARED_FOLDERS.includes(lower) &&
        !optionCategoryFolders.has(lower)
      );
    });

    // Only consider it a variant structure if we have at least 2 variant folders
    // or 1 variant folder + shared folders
    const hasVariants =
      detectedVariants.length >= 2 ||
      (detectedVariants.length >= 1 && sharedFolders.length >= 1);

    logger.info("FOMOD variant detection", {
      hasVariants,
      variants: detectedVariants,
      sharedFolders,
      fomodFolder,
      allFolders: folders,
    });

    return {
      hasVariants,
      variants: detectedVariants,
      sharedFolders,
      fomodFolder,
    };
  }

  /**
   * Get the game executable version for Bethesda games
   * Returns version string like "1.6.1170" or null if not found
   */
  private async getGameVersion(gameId: string): Promise<string | null> {
    const db = getDatabase();
    const game = db
      .prepare(
        `
      SELECT steam_app_id, install_path
      FROM games
      WHERE id = ?
    `,
      )
      .get(gameId) as
      | { steam_app_id: string; install_path: string | null }
      | undefined;

    if (!game?.install_path) {
      logger.warn("Game install path not found", { gameId });
      return null;
    }

    // Try to find game executable based on Steam AppID
    let exeName: string;
    switch (game.steam_app_id) {
      case "489830": // Skyrim SE
        exeName = "SkyrimSE.exe";
        break;
      case "377160": // Fallout 4
        exeName = "Fallout4.exe";
        break;
      case "72850": // Skyrim LE
        exeName = "TESV.exe";
        break;
      default:
        return null;
    }

    const exePath = path.join(game.install_path, exeName);

    try {
      // Try to read version from PE header using strings command
      // This is a simple approach that works on Linux
      const version = await this.extractExeVersion(exePath);
      logger.info("Detected game version", { gameId, version, exePath });
      return version;
    } catch (err) {
      logger.warn("Failed to detect game version", { gameId, error: err });
      return null;
    }
  }

  /**
   * Extract version string from Windows PE executable
   * Uses strings command to find version patterns
   */
  private extractExeVersion(exePath: string): Promise<string | null> {
    return new Promise((resolve) => {
      const proc = spawn("strings", ["-e", "l", exePath]);
      let output = "";

      proc.stdout.on("data", (data) => {
        output += data.toString();
      });

      proc.on("error", () => {
        resolve(null);
      });

      proc.on("close", () => {
        // Look for version patterns like "1.6.1170.0" or "1.6.1170"
        const versionMatch = output.match(/\b(1\.\d+\.\d+(?:\.\d+)?)\b/);
        if (versionMatch) {
          resolve(versionMatch[1]);
        } else {
          resolve(null);
        }
      });
    });
  }

  /**
   * Select the best variant folder based on game version
   * Returns the folder name to use, or null if no matching variant
   */
  private selectVariantForGameVersion(
    variants: string[],
    steamAppId: string,
    gameVersion: string | null,
  ): string | null {
    const knownVariants = GAME_VARIANTS[steamAppId] || [];

    if (variants.length === 0) return null;
    if (variants.length === 1) return variants[0];

    logger.info("Selecting variant from candidates", {
      variants,
      gameVersion,
      steamAppId,
    });

    // If we have a game version, try to find matching version-specific folders
    if (gameVersion) {
      // First, try to find folders with version numbers matching the game version
      // e.g., V1_6_1170_* for game version 1.6.1170
      const versionParts = gameVersion.split(".");
      if (versionParts.length >= 3) {
        const majorMinor = `V${versionParts[0]}_${versionParts[1]}`;
        const fullVersion = `V${versionParts[0]}_${versionParts[1]}_${versionParts[2]}`;

        // Find all variants matching the exact game version (e.g., V1_6_1170_*)
        const exactVersionMatches = variants.filter((v) =>
          v.toUpperCase().startsWith(fullVersion.toUpperCase()),
        );

        if (exactVersionMatches.length > 0) {
          const selected = this.selectBestCpuVariant(exactVersionMatches);
          logger.info("Selected variant by exact version match", {
            variant: selected,
            gameVersion,
            exactVersionMatches,
          });
          return selected;
        }

        // Find all variants matching major.minor version (e.g., V1_6_*)
        const majorMinorMatches = variants.filter((v) =>
          v.toUpperCase().startsWith(majorMinor.toUpperCase() + "_"),
        );

        if (majorMinorMatches.length > 0) {
          // Sort by version number descending to get closest match
          const selected = this.selectClosestVersion(
            majorMinorMatches,
            gameVersion,
          );
          logger.info("Selected variant by major.minor version match", {
            variant: selected,
            gameVersion,
            majorMinorMatches,
          });
          return selected;
        }
      }

      // Try known variants with exact folder name match
      for (const known of knownVariants.sort(
        (a, b) => b.priority - a.priority,
      )) {
        if (
          known.gameVersionPattern &&
          known.gameVersionPattern.test(gameVersion)
        ) {
          // Try exact match first
          const exactMatch = variants.find(
            (v) => v.toLowerCase() === known.folder.toLowerCase(),
          );
          if (exactMatch) {
            logger.info("Selected variant by known pattern (exact)", {
              variant: exactMatch,
              gameVersion,
              pattern: known.description,
            });
            return exactMatch;
          }

          // Try pattern match if available
          if (known.folderPattern) {
            const patternMatches = variants.filter((v) =>
              known.folderPattern!.test(v),
            );
            if (patternMatches.length > 0) {
              const selected = this.selectBestCpuVariant(patternMatches);
              logger.info("Selected variant by known folder pattern", {
                variant: selected,
                gameVersion,
                pattern: known.description,
                patternMatches,
              });
              return selected;
            }
          }
        }
      }
    }

    // Fallback: calculate priority for each variant
    const prioritized = variants
      .map((v) => {
        // Check exact match with known variants
        const exactKnown = knownVariants.find(
          (k) => k.folder.toLowerCase() === v.toLowerCase(),
        );
        if (exactKnown) {
          return { folder: v, priority: exactKnown.priority };
        }

        // Check pattern match with known variants
        for (const known of knownVariants) {
          if (known.folderPattern && known.folderPattern.test(v)) {
            return { folder: v, priority: known.priority };
          }
        }

        return { folder: v, priority: 0 };
      })
      .sort((a, b) => b.priority - a.priority);

    logger.info("Selected variant by priority fallback", {
      selected: prioritized[0]?.folder,
      variants: prioritized,
    });

    return prioritized[0]?.folder || variants[0];
  }

  /**
   * Select the best CPU variant from a list of folders
   * Prefers NOCUDA (safer for most users) and AVX2 (common modern CPUs)
   */
  private selectBestCpuVariant(variants: string[]): string {
    // CPU feature priority (higher = better for typical modern systems)
    const cpuFeaturePriority = (v: string): number => {
      const upper = v.toUpperCase();
      let score = 0;

      // Prefer NOCUDA (more compatible, doesn't require NVIDIA GPU)
      if (upper.includes("NOCUDA")) score += 100;
      else if (upper.includes("CUDA")) score += 50; // CUDA requires compatible NVIDIA GPU

      // AVX variant preferences (AVX2 is most common on modern CPUs)
      if (upper.includes("AVX2")) score += 40;
      else if (upper.includes("AVX512"))
        score += 30; // Less common
      else if (
        upper.includes("AVX") &&
        !upper.includes("AVX2") &&
        !upper.includes("AVX512")
      )
        score += 20;
      else if (upper.includes("NOAVX")) score += 10; // Fallback for old CPUs

      return score;
    };

    const sorted = variants
      .slice()
      .sort((a, b) => cpuFeaturePriority(b) - cpuFeaturePriority(a));
    logger.info("CPU variant selection", {
      selected: sorted[0],
      variants: sorted.map((v) => ({
        folder: v,
        score: cpuFeaturePriority(v),
      })),
    });
    return sorted[0];
  }

  /**
   * Select the closest version match from a list of version-prefixed folders
   * e.g., for game version 1.6.1170, prefer V1_6_1170 over V1_6_659
   */
  private selectClosestVersion(
    variants: string[],
    gameVersion: string,
  ): string {
    const gameVersionNum = this.parseVersionNumber(gameVersion);

    const withVersions = variants.map((v) => {
      // Extract version number from folder name like V1_6_1170_*
      const match = v.match(/V(\d+)_(\d+)_(\d+)/i);
      if (match) {
        const folderVersion = `${match[1]}.${match[2]}.${match[3]}`;
        const folderVersionNum = this.parseVersionNumber(folderVersion);
        // Prefer versions <= game version, closest to game version
        const diff = gameVersionNum - folderVersionNum;
        return {
          folder: v,
          versionNum: folderVersionNum,
          diff,
          compatible: diff >= 0, // Only compatible if folder version <= game version
        };
      }
      return { folder: v, versionNum: 0, diff: Infinity, compatible: false };
    });

    // Sort: compatible first, then by smallest diff, then by CPU features
    const sorted = withVersions
      .filter((v) => v.compatible)
      .sort((a, b) => a.diff - b.diff);

    if (sorted.length > 0) {
      // If multiple folders have the same version, select best CPU variant
      const bestVersion = sorted[0].versionNum;
      const sameVersion = sorted
        .filter((v) => v.versionNum === bestVersion)
        .map((v) => v.folder);
      if (sameVersion.length > 1) {
        return this.selectBestCpuVariant(sameVersion);
      }
      return sorted[0].folder;
    }

    // No compatible version found, return best CPU variant from all
    return this.selectBestCpuVariant(variants);
  }

  /**
   * Parse version string to comparable number
   * e.g., "1.6.1170" -> 1006001170
   */
  private parseVersionNumber(version: string): number {
    const parts = version.split(".").map((p) => parseInt(p, 10) || 0);
    return (
      (parts[0] || 0) * 1000000000 + (parts[1] || 0) * 1000000 + (parts[2] || 0)
    );
  }

  /**
   * Handle FOMOD variant structure by selecting appropriate variant
   * and merging with shared folders
   */
  private async handleFomodVariants(
    stagingPath: string,
    gameId: string,
    steamAppId: string,
  ): Promise<boolean> {
    const detection = await this.detectFomodVariants(stagingPath, steamAppId);

    // Also detect option categories (ESP/ESL, BSA/Loose, etc.)
    const optionCategories =
      await this.detectFomodOptionCategories(stagingPath);

    // Check if we have version variants OR option categories
    const hasVersionVariants = detection.hasVariants;
    const hasOptionCategories = optionCategories.length > 0;

    if (!hasVersionVariants && !hasOptionCategories) {
      return false;
    }

    const gameVersion = await this.getGameVersion(gameId);
    let selectedVariant: string | null = null;

    if (hasVersionVariants) {
      selectedVariant = this.selectVariantForGameVersion(
        detection.variants,
        steamAppId,
        gameVersion,
      );

      if (!selectedVariant && detection.variants.length > 0) {
        logger.warn("No suitable variant found", {
          variants: detection.variants,
          gameVersion,
        });
        // Don't return false - we might still have option categories to process
      }
    }

    logger.info("Handling FOMOD structure", {
      selectedVariant,
      sharedFolders: detection.sharedFolders,
      optionCategories: optionCategories.map((c) => ({
        name: c.name,
        selected: c.selectedFolder,
      })),
      gameVersion,
    });

    // Create a temporary directory for the merged content
    const tempDir = path.join(stagingPath, "_fomod_merge_temp");
    await fs.mkdir(tempDir, { recursive: true });

    try {
      // First, copy shared folders (Required, Data, etc. that aren't in option categories)
      for (const shared of detection.sharedFolders) {
        const sharedPath = path.join(stagingPath, shared);
        await this.copyDirContents(sharedPath, tempDir);
        logger.info("Merged shared folder", { folder: shared });
      }

      // Copy selected version variant
      if (selectedVariant) {
        const variantPath = path.join(stagingPath, selectedVariant);
        await this.copyDirContents(variantPath, tempDir);
        logger.info("Merged variant folder", { folder: selectedVariant });
      }

      // Copy selected option category folders
      for (const category of optionCategories) {
        if (category.selectedFolder) {
          const categoryPath = path.join(stagingPath, category.selectedFolder);
          await this.copyDirContents(categoryPath, tempDir);
          logger.info("Merged option category folder", {
            category: category.name,
            folder: category.selectedFolder,
          });
        }
      }

      // Remove original folders
      const entries = await fs.readdir(stagingPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === "_fomod_merge_temp") continue;
        const entryPath = path.join(stagingPath, entry.name);
        await fs.rm(entryPath, { recursive: true, force: true });
      }

      // Move merged content to staging root
      const mergedItems = await fs.readdir(tempDir);
      for (const item of mergedItems) {
        await fs.rename(path.join(tempDir, item), path.join(stagingPath, item));
      }

      // Remove temp directory
      await fs.rmdir(tempDir);

      logger.info("FOMOD handling complete", {
        selectedVariant,
        optionCategories: optionCategories
          .map((c) => c.selectedFolder)
          .filter(Boolean),
      });
      return true;
    } catch (error) {
      // Cleanup temp dir on error
      try {
        await fs.rm(tempDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      throw error;
    }
  }

  /**
   * Detect FOMOD option categories (ESP/ESL, BSA/Loose, etc.) present in the staging folder
   */
  private async detectFomodOptionCategories(stagingPath: string): Promise<
    Array<{
      name: string;
      options: string[];
      selectedFolder: string | null;
    }>
  > {
    const entries = await fs.readdir(stagingPath, { withFileTypes: true });
    const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    const foldersLower = folders.map((f) => f.toLowerCase());

    const detectedCategories: Array<{
      name: string;
      options: string[];
      selectedFolder: string | null;
    }> = [];

    for (const category of FOMOD_OPTION_CATEGORIES) {
      // Find which options from this category are present
      const presentOptions: Array<{ folder: string; priority: number }> = [];

      for (const option of category.options) {
        const folderIndex = foldersLower.indexOf(option.folder.toLowerCase());
        if (folderIndex !== -1) {
          presentOptions.push({
            folder: folders[folderIndex], // Use actual folder name (preserve case)
            priority: option.priority,
          });
        }
      }

      // If we have at least one option from this category
      if (presentOptions.length > 0) {
        // Sort by priority (highest first) and select the best option
        presentOptions.sort((a, b) => b.priority - a.priority);
        const selectedFolder = presentOptions[0].folder;

        detectedCategories.push({
          name: category.name,
          options: presentOptions.map((o) => o.folder),
          selectedFolder,
        });

        logger.info("Detected FOMOD option category", {
          category: category.name,
          options: presentOptions.map((o) => o.folder),
          selected: selectedFolder,
        });
      }
    }

    return detectedCategories;
  }

  /**
   * Copy directory contents recursively (merging into destination)
   */
  private async copyDirContents(
    srcDir: string,
    destDir: string,
  ): Promise<void> {
    const entries = await fs.readdir(srcDir, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);

      if (entry.isDirectory()) {
        await fs.mkdir(destPath, { recursive: true });
        await this.copyDirContents(srcPath, destPath);
      } else {
        // Ensure parent directory exists
        await fs.mkdir(path.dirname(destPath), { recursive: true });
        await fs.copyFile(srcPath, destPath);
      }
    }
  }

  /**
   * Detect numbered FOMOD choice folders (e.g., "00 Required", "01 Curvy", "27 Morph Files")
   * These are common in complex FOMOD installers like CBBE, BHUNP, etc.
   */
  private async detectNumberedFomodChoices(
    stagingPath: string,
  ): Promise<FomodConfig> {
    const entries = await fs.readdir(stagingPath, { withFileTypes: true });
    const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name);

    // Check if there's a fomod folder with ModuleConfig.xml first
    const fomodDir = folders.find((f) => f.toLowerCase() === "fomod");
    let hasXmlFomod = false;
    let xmlParsed = false;

    if (fomodDir) {
      try {
        const fomodPath = path.join(stagingPath, fomodDir);
        const fomodFiles = await fs.readdir(fomodPath);
        const hasModuleConfig = fomodFiles.some(
          (f) => f.toLowerCase() === "moduleconfig.xml",
        );
        if (hasModuleConfig) {
          hasXmlFomod = true;
          xmlParsed = true;
          logger.info("Detected XML-based FOMOD structure", {
            stagingPath,
            fomodDir,
          });
        }
      } catch {
        // Ignore errors reading fomod dir
      }
    }

    // Pattern: starts with digits followed by space and descriptive name
    // Examples: "00 Required", "01 Curvy", "27 Morph Files (Body)"
    const numberedPattern = /^(\d+)\s+(.+)$/;
    const numberedFolders = folders.filter((f) => numberedPattern.test(f));

    // Check if we have FOMOD structure with numbered folders OR XML-based FOMOD
    // Need at least 2 numbered folders to consider it a numbered FOMOD choice structure
    if (numberedFolders.length < 2 && !hasXmlFomod) {
      return {
        hasFomod: false,
        fomodType: "none",
        choices: [],
        applied: false,
        xmlParsed: false,
      };
    }

    // If we have XML FOMOD but no numbered folders, detect variant folders
    if (numberedFolders.length < 2 && hasXmlFomod) {
      // Look for variant folders (non-standard folders that contain Bethesda mod content)
      const variantChoices = await this.detectVariantFomodChoices(
        stagingPath,
        folders,
      );

      return {
        hasFomod: true,
        fomodType: "xml",
        choices: variantChoices,
        applied: false,
        xmlParsed,
        originalFolders: folders,
      };
    }

    // Build choices from numbered folders
    const choices: FomodChoice[] = [];

    for (const folder of numberedFolders) {
      const match = folder.match(numberedPattern);
      if (!match) continue;

      const [, numStr, displayName] = match;
      const num = parseInt(numStr, 10);
      const folderPath = path.join(stagingPath, folder);

      // Check if folder has actual content (not just empty or only subfolders)
      const hasContent = await this.folderHasModContent(folderPath);

      // Determine if this is likely a "required" folder
      const lowerName = displayName.toLowerCase();
      const isRequired =
        lowerName.includes("required") ||
        lowerName.includes("core") ||
        lowerName.includes("base") ||
        (num === 0 &&
          (lowerName.includes("main") || lowerName.includes("essential")));

      choices.push({
        name: folder,
        displayName: displayName.trim(),
        selected: isRequired, // Pre-select required folders
        required: isRequired,
        hasContent,
        category: this.inferCategory(displayName),
      });
    }

    // Sort choices by their number
    choices.sort((a, b) => {
      const numA = parseInt(a.name.match(/^(\d+)/)?.[1] || "0", 10);
      const numB = parseInt(b.name.match(/^(\d+)/)?.[1] || "0", 10);
      return numA - numB;
    });

    logger.info("Detected numbered FOMOD structure", {
      stagingPath,
      choiceCount: choices.length,
      hasFomodDir: !!fomodDir,
      choices: choices.map((c) => ({
        name: c.name,
        required: c.required,
        hasContent: c.hasContent,
      })),
    });

    return {
      hasFomod: true,
      fomodType: "numbered",
      choices,
      applied: false,
      xmlParsed,
      originalFolders: folders,
    };
  }

  /**
   * Detect variant-style FOMOD choices (folders like BillyysHuman, BillyysAdapted)
   * These contain Bethesda mod structure inside (meshes, SKSE, etc.)
   */
  private async detectVariantFomodChoices(
    stagingPath: string,
    folders: string[],
  ): Promise<FomodChoice[]> {
    const choices: FomodChoice[] = [];

    // Known Bethesda mod folders that indicate mod content
    const bethesdaFolders = [
      "textures",
      "meshes",
      "music",
      "shaders",
      "video",
      "interface",
      "fonts",
      "scripts",
      "facegen",
      "menus",
      "lodsettings",
      "sound",
      "strings",
      "skse",
      "f4se",
      "nemesis_engine",
      "source",
      "calientetools",
    ];

    // Folders to skip (not variant choices)
    const skipFolders = [
      "fomod",
      "data",
      "docs",
      "documentation",
      "optional",
      "readme",
    ];

    for (const folder of folders) {
      const folderLower = folder.toLowerCase();

      // Skip non-variant folders
      if (skipFolders.includes(folderLower)) continue;
      if (bethesdaFolders.includes(folderLower)) continue;

      const folderPath = path.join(stagingPath, folder);

      try {
        const subEntries = await fs.readdir(folderPath, {
          withFileTypes: true,
        });
        const subFolders = subEntries
          .filter((e) => e.isDirectory())
          .map((e) => e.name.toLowerCase());

        // Check if this folder contains Bethesda mod structure
        const hasBethesdaContent = subFolders.some((sf) =>
          bethesdaFolders.includes(sf),
        );

        if (hasBethesdaContent) {
          const hasContent = await this.folderHasModContent(folderPath);

          choices.push({
            name: folder,
            displayName: folder.replace(/([A-Z])/g, " $1").trim(), // CamelCase to spaces
            selected: true, // Default to selected for variant mods
            required: false,
            hasContent,
            category: "Module",
          });

          logger.debug("Detected variant FOMOD choice", { folder, hasContent });
        }
      } catch {
        // Skip folders we can't read
      }
    }

    logger.info("Detected variant FOMOD choices", {
      stagingPath,
      choiceCount: choices.length,
      choices: choices.map((c) => c.name),
    });

    return choices;
  }

  /**
   * Check if a folder contains actual mod content (meshes, textures, esp files, etc.)
   */
  private async folderHasModContent(folderPath: string): Promise<boolean> {
    const patterns = InstallManager.BETHESDA_STOP_PATTERNS;

    const checkDir = async (dir: string, depth: number): Promise<boolean> => {
      if (depth > 3) return false; // Don't go too deep

      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });

        // Check for stop pattern files
        const hasStopFile = entries.some(
          (e) =>
            e.isFile() &&
            patterns.fileExtensions.some((ext) =>
              e.name.toLowerCase().endsWith(ext),
            ),
        );
        if (hasStopFile) return true;

        // Check for stop pattern directories
        const hasStopDir = entries.some(
          (e) =>
            e.isDirectory() &&
            patterns.topLevelDirs.includes(e.name.toLowerCase()),
        );
        if (hasStopDir) return true;

        // Recursively check subdirectories
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const hasContent = await checkDir(
              path.join(dir, entry.name),
              depth + 1,
            );
            if (hasContent) return true;
          }
        }
      } catch {
        // Ignore errors
      }

      return false;
    };

    return checkDir(folderPath, 0);
  }

  /**
   * Infer a category from the display name for grouping choices
   */
  private inferCategory(displayName: string): string {
    const lower = displayName.toLowerCase();

    if (
      lower.includes("required") ||
      lower.includes("core") ||
      lower.includes("base")
    ) {
      return "Required";
    }
    if (
      lower.includes("body") ||
      lower.includes("curvy") ||
      lower.includes("slim") ||
      lower.includes("vanilla")
    ) {
      return "Body Shape";
    }
    if (
      lower.includes("outfit") ||
      lower.includes("armor") ||
      lower.includes("clothing")
    ) {
      return "Outfits";
    }
    if (lower.includes("underwear") || lower.includes("lingerie")) {
      return "Underwear";
    }
    if (lower.includes("morph") || lower.includes("bodyslide")) {
      return "Morphs";
    }
    if (lower.includes("texture") || lower.includes("skin")) {
      return "Textures";
    }
    if (
      lower.includes("face") ||
      lower.includes("brow") ||
      lower.includes("hair")
    ) {
      return "Face";
    }
    if (lower.includes("nevernude")) {
      return "NeverNude";
    }

    return "Options";
  }

  /**
   * Apply selected FOMOD choices by merging them into the staging root
   */
  async applyFomodChoices(
    modId: string,
    selectedChoices: string[],
  ): Promise<{ success: boolean; error?: string }> {
    const db = getDatabase();

    // Get mod info
    const mod = db
      .prepare(
        "SELECT staging_path, fomod_config, game_id FROM mods WHERE id = ?",
      )
      .get(modId) as
      | { staging_path: string; fomod_config: string | null; game_id: string }
      | undefined;

    if (!mod) {
      return { success: false, error: "Mod not found" };
    }

    const stagingPath = mod.staging_path;

    // Parse existing FOMOD config
    let fomodConfig: FomodConfig;
    try {
      fomodConfig = mod.fomod_config ? JSON.parse(mod.fomod_config) : null;
    } catch {
      return { success: false, error: "Invalid FOMOD configuration" };
    }

    if (!fomodConfig || !fomodConfig.hasFomod) {
      return { success: false, error: "Mod does not have FOMOD configuration" };
    }

    if (fomodConfig.applied) {
      return {
        success: false,
        error: "FOMOD choices have already been applied",
      };
    }

    logger.info("Applying FOMOD choices", { modId, selectedChoices });

    try {
      // Validate that selected choices exist
      const availableChoices = fomodConfig.choices.map((c) => c.name);
      const invalidChoices = selectedChoices.filter(
        (c) => !availableChoices.includes(c),
      );
      if (invalidChoices.length > 0) {
        return {
          success: false,
          error: `Invalid choices: ${invalidChoices.join(", ")}`,
        };
      }

      // Create temp directory for merged content
      const tempDir = path.join(stagingPath, "_fomod_apply_temp");
      await fs.mkdir(tempDir, { recursive: true });

      // Sort choices by their number to ensure proper merge order
      const sortedChoices = [...selectedChoices].sort((a, b) => {
        const numA = parseInt(a.match(/^(\d+)/)?.[1] || "0", 10);
        const numB = parseInt(b.match(/^(\d+)/)?.[1] || "0", 10);
        return numA - numB;
      });

      // Copy each selected choice folder's contents (in order, later overwrites earlier)
      for (const choiceName of sortedChoices) {
        const choicePath = path.join(stagingPath, choiceName);
        try {
          const stat = await fs.stat(choicePath);
          if (stat.isDirectory()) {
            await this.copyDirContents(choicePath, tempDir);
            logger.info("Merged FOMOD choice", { choice: choiceName });
          }
        } catch (err) {
          logger.warn("Failed to merge FOMOD choice", {
            choice: choiceName,
            error: err,
          });
        }
      }

      // Remove all original folders (including non-selected choices)
      const entries = await fs.readdir(stagingPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === "_fomod_apply_temp") continue;
        const entryPath = path.join(stagingPath, entry.name);
        await fs.rm(entryPath, { recursive: true, force: true });
      }

      // Move merged content to staging root
      const mergedItems = await fs.readdir(tempDir);
      for (const item of mergedItems) {
        await fs.rename(path.join(tempDir, item), path.join(stagingPath, item));
      }

      // Remove temp directory
      await fs.rmdir(tempDir);

      // Normalize the folder structure after merging
      await this.normalizeBethesdaFolders(stagingPath, mod.game_id);

      // Update FOMOD config to mark as applied
      fomodConfig.applied = true;
      fomodConfig.choices = fomodConfig.choices.map((c) => ({
        ...c,
        selected: selectedChoices.includes(c.name),
      }));

      // Update database
      db.prepare("UPDATE mods SET fomod_config = ? WHERE id = ?").run(
        JSON.stringify(fomodConfig),
        modId,
      );

      // Re-scan and update mod files in database
      const files = await this.getFilesRecursive(stagingPath, stagingPath);
      files.forEach((f) => (f.modId = modId));

      // Delete old files and insert new ones
      db.prepare("DELETE FROM mod_files WHERE mod_id = ?").run(modId);
      const insertFile = db.prepare(`
        INSERT INTO mod_files (id, mod_id, relative_path, size)
        VALUES (?, ?, ?, ?)
      `);
      db.transaction(() => {
        for (const file of files) {
          insertFile.run(file.id, modId, file.relativePath, file.size);
        }
      })();

      logger.info("FOMOD choices applied successfully", {
        modId,
        selectedChoices,
        newFileCount: files.length,
      });

      return { success: true };
    } catch (error) {
      logger.error("Failed to apply FOMOD choices", { modId, error });
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Get FOMOD configuration for a mod
   */
  getFomodConfig(modId: string): FomodConfig | null {
    const db = getDatabase();
    const mod = db
      .prepare("SELECT fomod_config FROM mods WHERE id = ?")
      .get(modId) as { fomod_config: string | null } | undefined;

    if (!mod?.fomod_config) {
      return null;
    }

    try {
      return JSON.parse(mod.fomod_config);
    } catch {
      return null;
    }
  }

  /**
   * Scan an existing mod for FOMOD structure (useful for mods installed before this feature)
   */
  async scanModForFomod(modId: string): Promise<FomodConfig | null> {
    const db = getDatabase();
    const mod = db
      .prepare("SELECT staging_path FROM mods WHERE id = ?")
      .get(modId) as { staging_path: string } | undefined;

    if (!mod) {
      return null;
    }

    const fomodConfig = await this.detectNumberedFomodChoices(mod.staging_path);

    if (fomodConfig.hasFomod) {
      // Save to database
      db.prepare("UPDATE mods SET fomod_config = ? WHERE id = ?").run(
        JSON.stringify(fomodConfig),
        modId,
      );
    }

    return fomodConfig;
  }

  /**
   * Repair staging folder structures for all mods of a game.
   * This fixes mods that were installed before normalization logic was added.
   * Returns number of mods that were repaired.
   */
  async repairModFolderStructures(
    gameId: string,
  ): Promise<{ repaired: number; errors: string[] }> {
    const db = getDatabase();
    const errors: string[] = [];
    let repaired = 0;

    // Get all mods for this game
    const mods = db
      .prepare(
        `
      SELECT id, name, staging_path FROM mods WHERE game_id = ?
    `,
      )
      .all(gameId) as Array<{ id: string; name: string; staging_path: string }>;

    logger.info("Starting mod folder structure repair", {
      gameId,
      modCount: mods.length,
    });

    for (const mod of mods) {
      try {
        // Check if staging path exists
        try {
          await fs.access(mod.staging_path);
        } catch {
          logger.warn("Mod staging path does not exist, skipping", {
            modId: mod.id,
            stagingPath: mod.staging_path,
          });
          continue;
        }

        // Run normalization on existing staging folder
        const wasRepaired = await this.repairSingleModFolder(
          mod.staging_path,
          gameId,
        );
        if (wasRepaired) {
          repaired++;
          logger.info("Repaired mod folder structure", {
            modId: mod.id,
            name: mod.name,
          });
        }
      } catch (error) {
        const errorMsg = `Failed to repair mod "${mod.name}": ${error instanceof Error ? error.message : String(error)}`;
        errors.push(errorMsg);
        logger.error("Failed to repair mod folder structure", {
          error,
          modId: mod.id,
        });
      }
    }

    logger.info("Mod folder structure repair complete", {
      gameId,
      repaired,
      errors: errors.length,
    });
    return { repaired, errors };
  }

  /**
   * Repair a single mod's staging folder structure.
   * Returns true if any changes were made.
   */
  private async repairSingleModFolder(
    stagingPath: string,
    gameId: string,
  ): Promise<boolean> {
    const db = getDatabase();
    const game = db
      .prepare("SELECT steam_app_id FROM games WHERE id = ?")
      .get(gameId) as { steam_app_id: string } | undefined;
    if (!game) return false;

    const gameMapping = getGameMapping(game.steam_app_id);
    if (!gameMapping?.pluginExtensions) {
      // Not a Bethesda game with plugin support
      return false;
    }

    let modified = false;
    const entries = await fs.readdir(stagingPath, { withFileTypes: true });
    const entryNames = entries.map((e) => e.name.toLowerCase());

    // Check for Plugins/ folder at root that should be SKSE/Plugins/
    const pluginsFolderEntry = entries.find(
      (e) => e.isDirectory() && e.name.toLowerCase() === "plugins",
    );
    if (pluginsFolderEntry && !entryNames.includes("skse")) {
      const pluginsPath = path.join(stagingPath, pluginsFolderEntry.name);
      const pluginContents = await fs.readdir(pluginsPath);

      // Check if it contains SKSE-related files (.dll, .bin, .ini for plugins)
      const hasSKSEContent = pluginContents.some((f) => {
        const lower = f.toLowerCase();
        return (
          lower.endsWith(".dll") ||
          lower.startsWith("versionlib") ||
          lower.endsWith(".bin")
        );
      });

      if (hasSKSEContent) {
        // Move Plugins/ to SKSE/Plugins/
        const sksePath = path.join(stagingPath, "SKSE");
        const newPluginsPath = path.join(sksePath, "Plugins");
        await fs.mkdir(sksePath, { recursive: true });
        await fs.rename(pluginsPath, newPluginsPath);
        logger.info("Repair: Normalized Plugins/ to SKSE/Plugins/", {
          stagingPath,
        });
        modified = true;
      }
    }

    // Check for loose .dll files at root that should be in SKSE/Plugins/
    const looseDlls = entries.filter(
      (e) => e.isFile() && e.name.toLowerCase().endsWith(".dll"),
    );

    if (
      looseDlls.length > 0 &&
      !entryNames.includes("skse") &&
      !entryNames.includes("data")
    ) {
      // These might be SKSE plugins - check if they're not obvious game files
      const possibleSKSEPlugins = looseDlls.filter((dll) => {
        const name = dll.name.toLowerCase();
        // Skip obvious non-SKSE files
        return (
          !name.startsWith("bink") &&
          !name.startsWith("steam") &&
          !name.startsWith("x3daudio")
        );
      });

      if (possibleSKSEPlugins.length > 0) {
        const sksePath = path.join(stagingPath, "SKSE", "Plugins");
        await fs.mkdir(sksePath, { recursive: true });

        for (const dll of possibleSKSEPlugins) {
          const oldPath = path.join(stagingPath, dll.name);
          const newPath = path.join(sksePath, dll.name);
          await fs.rename(oldPath, newPath);
          logger.info("Repair: Moved loose DLL to SKSE/Plugins/", {
            dll: dll.name,
          });
          modified = true;
        }
      }
    }

    return modified;
  }
}

export const installManager = new InstallManager();
