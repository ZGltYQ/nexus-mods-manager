import fs from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../utils/logger";
import { getDatabase } from "../database";
import { getGameMapping } from "@shared/constants/games";
import { DEFAULT_SETTINGS } from "@shared/constants";
import { vcRuntimeService } from "./VcRuntimeService";
import type { DeploymentResult, ModConflict } from "@shared/types";
import type {
  DeploymentManifestEntry,
  DeploymentDiff,
  PluginInfo,
} from "@shared/types/mod";

// Backup suffix used by Vortex - we use the same for compatibility
const BACKUP_TAG = ".vortex_backup";

// Concurrency limit for parallel file operations
const PARALLEL_LIMIT = 100;

/**
 * Execute tasks in parallel with a concurrency limit
 */
async function parallelLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;

  async function worker(): Promise<void> {
    while (index < items.length) {
      const currIndex = index++;
      results[currIndex] = await fn(items[currIndex]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}

// Canonical case for Bethesda game folders - ensures consistent casing on Linux
// Maps lowercase folder names to their proper Title Case
const BETHESDA_CANONICAL_CASE: Record<string, string> = {
  textures: "Textures",
  meshes: "Meshes",
  scripts: "Scripts",
  interface: "Interface",
  sound: "Sound",
  music: "Music",
  video: "Video",
  strings: "Strings",
  seq: "SEQ",
  grass: "Grass",
  lodsettings: "LODSettings",
  fonts: "Fonts",
  shaders: "Shaders",
  skse: "SKSE",
  f4se: "F4SE",
  obse: "OBSE",
  nvse: "NVSE",
  source: "Source",
  calientetools: "CalienteTools",
  nemesis_engine: "Nemesis_Engine",
  dialogueviews: "DialogueViews",
  facegen: "FaceGen",
  facegendata: "FaceGenData",
  // Subfolders inside Meshes/Textures that need consistent case
  actors: "actors",
  character: "character",
  animations: "Animations",
  behaviors: "Behaviors",
  characterassets: "CharacterAssets",
  facemods: "FaceMods",
  // OStim/animation related
  ostim: "OStim",
  osex: "OSEX",
  // Common texture subfolders
  landscape: "Landscape",
  architecture: "Architecture",
  clutter: "Clutter",
  armor: "Armor",
  weapons: "Weapons",
};

// Pattern to detect numbered/lettered FOMOD choice folders
// Matches patterns like: "00 Required", "01 Curvy", "15 RaceMenuMorphs", "06A COT",
// "0. Required Installations", "A1 - Main Demo", "B1 - Alternate"
// These folders should be stripped from deployment paths
const FOMOD_NUMBERED_FOLDER_PATTERN =
  /^([A-Za-z]?\d+[A-Za-z]?\s*[-.]?\s*.+|\d+\.\s*.+)$/;

// Known Bethesda mod top-level folders that indicate we've found the actual mod content
const BETHESDA_MOD_FOLDERS = [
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
  "nemesis_engine",
  "facegendata", // Animation mods use Nemesis_Engine
];

// File extensions that indicate mod root
const BETHESDA_MOD_EXTENSIONS = [".esp", ".esm", ".esl", ".bsa", ".ba2"];

// Path remappings for common mod packaging mistakes
// Many SKSE plugins are packaged with just "Plugins/" instead of "SKSE/Plugins/"
// This maps incorrect top-level folders to the correct paths
const SKSE_PATH_REMAPPINGS: Record<string, string> = {
  plugins: "SKSE/Plugins", // Most common: Plugins/ -> SKSE/Plugins/
};

// File extensions that indicate SKSE plugin content (used for path remapping detection)
const SKSE_PLUGIN_EXTENSIONS = [".dll", ".pdb", ".ini", ".toml", ".json"];

// Folders that should be stripped from the path because the game's mod folder IS the Data folder
// Some mods are packaged with the full path like "Data/textures/..." instead of just "textures/..."
const STRIP_PREFIX_FOLDERS = ["data"];

/**
 * Parse an ESP/ESM/ESL file to extract its master dependencies (MAST records)
 * The TES4/TES5 format stores master references in MAST subrecords within the file header
 */
async function parsePluginMasters(pluginPath: string): Promise<string[]> {
  const masters: string[] = [];

  try {
    const fileHandle = await fs.open(pluginPath, "r");
    try {
      // Read first 8KB which should contain all header info including masters
      const buffer = Buffer.alloc(8192);
      const { bytesRead } = await fileHandle.read(buffer, 0, 8192, 0);

      if (bytesRead < 24) {
        return masters;
      }

      // Verify this is a TES4 record (ESP/ESM header)
      const recordType = buffer.toString("ascii", 0, 4);
      if (recordType !== "TES4") {
        return masters;
      }

      // Get record size (bytes 4-7, little endian)
      const recordSize = buffer.readUInt32LE(4);
      const headerEnd = Math.min(24 + recordSize, bytesRead);

      // Scan for MAST subrecords starting after the record header (24 bytes)
      let pos = 24;
      while (pos < headerEnd - 6) {
        const subType = buffer.toString("ascii", pos, pos + 4);
        const subSize = buffer.readUInt16LE(pos + 4);

        if (subType === "MAST") {
          // MAST contains a null-terminated string
          const masterName = buffer.toString(
            "utf8",
            pos + 6,
            pos + 6 + subSize - 1,
          );
          if (masterName) {
            masters.push(masterName);
          }
        }

        // Move to next subrecord
        pos += 6 + subSize;

        // Safety check for malformed files
        if (subSize === 0 || pos > headerEnd) {
          break;
        }
      }
    } finally {
      await fileHandle.close();
    }
  } catch (error) {
    logger.debug("Failed to parse plugin masters", { pluginPath, error });
  }

  return masters;
}

/**
 * Topologically sort plugins based on their master dependencies
 * Masters must load before plugins that depend on them
 */
function sortPluginsByDependency(
  plugins: Array<{ filename: string; masters: string[] }>,
  existingOrder: Map<string, number>,
): string[] {
  const graph = new Map<string, Set<string>>(); // plugin -> set of masters it depends on
  const pluginSet = new Set(plugins.map((p) => p.filename.toLowerCase()));

  // Build dependency graph
  for (const plugin of plugins) {
    const lowerName = plugin.filename.toLowerCase();
    const deps = new Set<string>();

    for (const master of plugin.masters) {
      const lowerMaster = master.toLowerCase();
      // Only add as dependency if the master is also in our plugin list
      if (pluginSet.has(lowerMaster)) {
        deps.add(lowerMaster);
      }
    }

    graph.set(lowerName, deps);
  }

  // Kahn's algorithm for topological sort
  const inDegree = new Map<string, number>();
  for (const [node, deps] of graph) {
    if (!inDegree.has(node)) inDegree.set(node, 0);
    inDegree.set(node, deps.size);
  }

  // Find nodes with no dependencies
  const queue: string[] = [];
  for (const [node, degree] of inDegree) {
    if (degree === 0) queue.push(node);
  }

  // Sort nodes at same level by their existing order
  queue.sort(
    (a, b) => (existingOrder.get(a) ?? 999) - (existingOrder.get(b) ?? 999),
  );

  const sorted: string[] = [];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const node = queue.shift()!;
    if (visited.has(node)) continue;
    visited.add(node);
    sorted.push(node);

    // Reduce in-degree for nodes that depend on this one
    for (const [other, deps] of graph) {
      if (deps.has(node) && !visited.has(other)) {
        const newDegree = (inDegree.get(other) || 1) - 1;
        inDegree.set(other, newDegree);
        if (newDegree === 0) {
          queue.push(other);
          // Re-sort to maintain order preference
          queue.sort(
            (a, b) =>
              (existingOrder.get(a) ?? 999) - (existingOrder.get(b) ?? 999),
          );
        }
      }
    }
  }

  // Add any remaining plugins (circular deps or disconnected)
  for (const plugin of plugins) {
    const lower = plugin.filename.toLowerCase();
    if (!visited.has(lower)) {
      sorted.push(lower);
    }
  }

  // Return original case filenames in sorted order
  const lowerToOriginal = new Map(
    plugins.map((p) => [p.filename.toLowerCase(), p.filename]),
  );
  return sorted.map((lower) => lowerToOriginal.get(lower) || lower);
}

interface ProtonSettings {
  useCopyMode: boolean;
  autoInstallVcruntime: boolean;
  handleCaseSensitivity: boolean;
}

export class DeploymentManager {
  // Cache of existing folder cases: lowercase path -> actual case path
  private folderCaseCache: Map<string, string> = new Map();

  /**
   * Get Proton-related settings from the database
   */
  private getProtonSettings(): ProtonSettings {
    const db = getDatabase();

    const getSettingValue = <T>(key: string, defaultValue: T): T => {
      const row = db
        .prepare("SELECT value FROM settings WHERE key = ?")
        .get(key) as { value: string } | undefined;
      if (row) {
        try {
          return JSON.parse(row.value) as T;
        } catch {
          return defaultValue;
        }
      }
      return defaultValue;
    };

    return {
      useCopyMode: getSettingValue(
        "proton.useCopyMode",
        DEFAULT_SETTINGS.proton.useCopyMode,
      ),
      autoInstallVcruntime: getSettingValue(
        "proton.autoInstallVcruntime",
        DEFAULT_SETTINGS.proton.autoInstallVcruntime,
      ),
      handleCaseSensitivity: getSettingValue(
        "proton.handleCaseSensitivity",
        DEFAULT_SETTINGS.proton.handleCaseSensitivity,
      ),
    };
  }

  /**
   * Build a case-insensitive map of existing folders in the game directory.
   * This allows resolving the correct case when deploying on case-sensitive filesystems (Linux).
   * For example, if game has "Scripts" folder and mod has "scripts/foo.pex",
   * this ensures we deploy to "Scripts/foo.pex" instead of creating a new "scripts" folder.
   */
  private async buildFolderCaseCache(modPath: string): Promise<void> {
    this.folderCaseCache.clear();

    const scanDir = async (
      dirPath: string,
      relativePath: string = "",
    ): Promise<void> => {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });

        for (const entry of entries) {
          if (entry.isDirectory() || entry.isSymbolicLink()) {
            // For symlinks, check if they point to directories
            const fullPath = path.join(dirPath, entry.name);
            let isDir = entry.isDirectory();

            if (entry.isSymbolicLink()) {
              try {
                const stat = await fs.stat(fullPath);
                isDir = stat.isDirectory();
              } catch {
                // Broken symlink, skip
                continue;
              }
            }

            if (isDir) {
              const entryRelPath = relativePath
                ? path.join(relativePath, entry.name)
                : entry.name;
              const normalizedPath = entryRelPath.toLowerCase();

              // Store the actual case path
              this.folderCaseCache.set(normalizedPath, entryRelPath);

              // Recurse into subdirectory
              await scanDir(fullPath, entryRelPath);
            }
          }
        }
      } catch {
        // Directory doesn't exist or can't be read
      }
    };

    await scanDir(modPath);
    logger.info("Built folder case cache", {
      entries: this.folderCaseCache.size,
    });
  }

  /**
   * Strip FOMOD numbered folder prefixes from a relative path and apply path remappings.
   * For example: "00 Required (Slim)/CalienteTools/BodySlide/..." -> "CalienteTools/BodySlide/..."
   * Also handles variant folders like "BillyysHuman/Meshes/..." -> "Meshes/..."
   * Also remaps common packaging mistakes like "Plugins/" -> "SKSE/Plugins/"
   * This handles mods where FOMOD choices weren't properly applied.
   */
  private normalizeFomodPath(relativePath: string): string {
    const parts = relativePath.split(path.sep);
    let startIndex = 0;

    // Skip FOMOD numbered folders at the beginning of the path
    while (startIndex < parts.length) {
      const part = parts[startIndex];
      const partLower = part.toLowerCase();

      // Check if this looks like a numbered FOMOD folder
      if (FOMOD_NUMBERED_FOLDER_PATTERN.test(part)) {
        startIndex++;
        continue;
      }

      // Check if this is a 'fomod' folder (installer metadata, skip it entirely)
      if (partLower === "fomod") {
        // Skip the entire fomod metadata folder - these files shouldn't be deployed
        return "";
      }

      // Check if we've reached actual mod content
      // If first remaining part is a known Bethesda mod folder or has a mod extension, stop stripping
      if (BETHESDA_MOD_FOLDERS.includes(partLower)) {
        break;
      }

      // Check if it's a plugin file at root
      if (
        startIndex === parts.length - 1 &&
        BETHESDA_MOD_EXTENSIONS.some((ext) => partLower.endsWith(ext))
      ) {
        break;
      }

      // Check if this is a variant folder containing Bethesda mod structure
      // e.g., "BillyysHuman/Meshes/..." should become "Meshes/..."
      // Look at the NEXT part to see if it's a Bethesda folder
      if (startIndex + 1 < parts.length) {
        const nextPartLower = parts[startIndex + 1].toLowerCase();
        if (BETHESDA_MOD_FOLDERS.includes(nextPartLower)) {
          // This folder contains Bethesda structure - strip it
          logger.debug(
            "Stripping variant folder containing Bethesda structure",
            { folder: part, nextFolder: parts[startIndex + 1] },
          );
          startIndex++;
          continue;
        }
      }

      // Not a FOMOD folder and not a known mod folder - keep checking
      break;
    }

    let normalizedPath =
      startIndex === 0 ? relativePath : parts.slice(startIndex).join(path.sep);

    // Strip "Data/" prefix if present - the game's mod folder IS the Data folder
    // Some mods are packaged with full paths like "Data/textures/..." instead of "textures/..."
    let normalizedParts = normalizedPath.split(path.sep);
    if (normalizedParts.length >= 2) {
      const firstPartLower = normalizedParts[0].toLowerCase();
      if (STRIP_PREFIX_FOLDERS.includes(firstPartLower)) {
        normalizedParts.shift(); // Remove "Data"
        normalizedPath = normalizedParts.join(path.sep);
        logger.debug("Stripped Data prefix", {
          original: relativePath,
          normalized: normalizedPath,
        });
      }
    }

    // Apply SKSE path remappings (e.g., "Plugins/" -> "SKSE/Plugins/")
    // Only remap if the folder contains SKSE plugin files (DLL, INI, etc.)
    normalizedParts = normalizedPath.split(path.sep);
    if (normalizedParts.length >= 1) {
      const firstPartLower = normalizedParts[0].toLowerCase();
      const remappedPath = SKSE_PATH_REMAPPINGS[firstPartLower];

      if (remappedPath) {
        // Check if this looks like SKSE plugin content (has DLL or related files)
        const fileName =
          normalizedParts[normalizedParts.length - 1].toLowerCase();
        const isSKSEContent = SKSE_PLUGIN_EXTENSIONS.some((ext) =>
          fileName.endsWith(ext),
        );

        if (isSKSEContent) {
          // Replace the first part with the remapped path
          normalizedParts.shift(); // Remove "Plugins"
          normalizedPath = path.join(remappedPath, ...normalizedParts);
          logger.debug("Remapped SKSE path", {
            original: relativePath,
            normalized: normalizedPath,
          });
        }
      }
    }

    if (normalizedPath !== relativePath) {
      logger.debug("Normalized path", {
        original: relativePath,
        normalized: normalizedPath,
      });
    }
    return normalizedPath;
  }

  /**
   * Resolve a relative path to use the correct case for existing folders.
   * Canonical case for known Bethesda folders takes priority over cache.
   * Cache is only used for folders without defined canonical case.
   * This ensures consistent casing on Linux even when wrong-case folders exist.
   */
  private resolveCaseCorrectPath(relativePath: string): string {
    const parts = relativePath.split(path.sep);
    const resolvedParts: string[] = [];

    for (let i = 0; i < parts.length; i++) {
      let part = parts[i];
      const partLower = part.toLowerCase();

      // Check if this folder has a canonical case defined
      const canonicalCase = BETHESDA_CANONICAL_CASE[partLower];

      if (canonicalCase) {
        // Canonical case takes priority - always use it
        part = canonicalCase;
        resolvedParts.push(part);
      } else {
        // No canonical case defined - check cache for existing folder case
        const currentPath = [...resolvedParts, part].join(path.sep);
        const normalizedPath = currentPath.toLowerCase();
        const cachedPath = this.folderCaseCache.get(normalizedPath);

        if (cachedPath && i < parts.length - 1) {
          // This is a directory and we have a cached case - use the cached parts
          const cachedParts = cachedPath.split(path.sep);
          resolvedParts.length = 0; // Clear
          resolvedParts.push(...cachedParts);
        } else {
          resolvedParts.push(part);
        }
      }
    }

    return resolvedParts.join(path.sep);
  }
  /**
   * Build the desired deployment state from enabled mods
   * Does NOT modify filesystem - just computes what should be deployed
   * Uses parallel file stat operations for better performance
   */
  private async buildDesiredState(
    gameId: string,
    modPath: string,
  ): Promise<Map<string, DeploymentManifestEntry>> {
    const db = getDatabase();

    // Get enabled mods ordered by load_order
    const mods = db
      .prepare(
        "SELECT * FROM mods WHERE game_id = ? AND enabled = 1 ORDER BY load_order",
      )
      .all(gameId) as Record<string, unknown>[];

    // Collect all files to process
    interface FileToProcess {
      mod: Record<string, unknown>;
      file: Record<string, unknown>;
    }
    const filesToProcess: FileToProcess[] = [];

    for (const mod of mods) {
      const modFiles = db
        .prepare("SELECT * FROM mod_files WHERE mod_id = ?")
        .all(mod.id as string) as Record<string, unknown>[];

      for (const file of modFiles) {
        filesToProcess.push({ mod, file });
      }
    }

    logger.info("Building desired state", {
      totalFiles: filesToProcess.length,
    });

    // Process files in parallel to get mtimes
    const processedFiles = await parallelLimit(
      filesToProcess,
      PARALLEL_LIMIT,
      async ({ mod, file }) => {
        const relativePath = file.relative_path as string;
        const sourcePath = path.join(mod.staging_path as string, relativePath);

        // Normalize FOMOD paths (strip numbered folder prefixes like "00 Required (Slim)/")
        const normalizedRelPath = this.normalizeFomodPath(relativePath);

        // Skip fomod metadata files (they return empty string from normalizeFomodPath)
        if (!normalizedRelPath) {
          return null; // Will be filtered out
        }

        // Resolve the correct case for existing folders on case-sensitive filesystems
        const caseCorrectRelPath =
          this.resolveCaseCorrectPath(normalizedRelPath);
        const targetPath = path.join(modPath, caseCorrectRelPath);

        // Get source file mtime
        let mtime = 0;
        try {
          const stat = await fs.stat(sourcePath);
          mtime = Math.floor(stat.mtimeMs);
        } catch {
          /* file may not exist */
        }

        // Normalize path for consistent keys (lowercase for comparison)
        const normalizedPath = targetPath.toLowerCase();

        return {
          normalizedPath,
          entry: {
            relPath: caseCorrectRelPath,
            sourcePath,
            targetPath,
            modId: mod.id as string,
            modName: mod.name as string,
            mtime,
          },
        };
      },
    );

    // Build map - later mods overwrite earlier ones (last mod wins)
    // Filter out null entries (fomod metadata files that shouldn't be deployed)
    const desiredState = new Map<string, DeploymentManifestEntry>();
    for (const result of processedFiles) {
      if (result !== null) {
        desiredState.set(result.normalizedPath, result.entry);
      }
    }

    return desiredState;
  }

  /**
   * Load previous deployment state from database
   */
  private async loadPreviousState(
    gameId: string,
  ): Promise<Map<string, DeploymentManifestEntry>> {
    const db = getDatabase();

    const deployment = db
      .prepare("SELECT * FROM deployments WHERE game_id = ?")
      .get(gameId) as Record<string, unknown> | undefined;

    if (!deployment) {
      return new Map();
    }

    const deployedFiles = db
      .prepare(
        `
        SELECT df.*, m.name as mod_name
        FROM deployed_files df
        JOIN mods m ON df.mod_id = m.id
        WHERE df.deployment_id = ?
      `,
      )
      .all(deployment.id as string) as Record<string, unknown>[];

    const previousState = new Map<string, DeploymentManifestEntry>();

    for (const file of deployedFiles) {
      const targetPath = file.target_path as string;
      const normalizedPath = targetPath.toLowerCase();

      previousState.set(normalizedPath, {
        relPath: path.basename(targetPath),
        sourcePath: file.source_path as string,
        targetPath,
        modId: file.mod_id as string,
        modName: (file.mod_name as string) || "Unknown",
        mtime: (file.mtime as number) || 0,
      });
    }

    return previousState;
  }

  /**
   * Compute the diff between previous and desired deployment states
   */
  private computeDiff(
    previous: Map<string, DeploymentManifestEntry>,
    desired: Map<string, DeploymentManifestEntry>,
  ): DeploymentDiff {
    const added: DeploymentManifestEntry[] = [];
    const removed: DeploymentManifestEntry[] = [];
    const sourceChanged: DeploymentManifestEntry[] = [];
    const contentChanged: DeploymentManifestEntry[] = [];
    let unchanged = 0;

    // Find removed and changed files
    for (const [key, prevEntry] of previous) {
      const desiredEntry = desired.get(key);

      if (!desiredEntry) {
        // File no longer in deployment
        removed.push(prevEntry);
      } else if (desiredEntry.modId !== prevEntry.modId) {
        // Different mod now owns this file
        sourceChanged.push(desiredEntry);
      } else if (
        desiredEntry.mtime !== prevEntry.mtime &&
        desiredEntry.mtime > 0
      ) {
        // Same mod but file content changed
        contentChanged.push(desiredEntry);
      } else {
        unchanged++;
      }
    }

    // Find added files
    for (const [key, desiredEntry] of desired) {
      if (!previous.has(key)) {
        added.push(desiredEntry);
      }
    }

    return { added, removed, sourceChanged, contentChanged, unchanged };
  }

  /**
   * Remove a deployed file (symlink or copy) and restore backup if exists
   */
  private async removeDeployedFile(
    entry: DeploymentManifestEntry,
    useCopyMode?: boolean,
  ): Promise<void> {
    const backupPath = entry.targetPath + BACKUP_TAG;

    try {
      const stat = await fs.lstat(entry.targetPath);
      const isSymlink = stat.isSymbolicLink();
      const isFile = stat.isFile() && !isSymlink;

      // Remove if it's a symlink OR a regular file in copy mode
      if (isSymlink || (isFile && useCopyMode)) {
        await fs.unlink(entry.targetPath);
        logger.info("Removed deployed file", {
          targetPath: entry.targetPath,
          type: isSymlink ? "symlink" : "copy",
        });

        // Restore backup if exists
        try {
          await fs.access(backupPath);
          await fs.rename(backupPath, entry.targetPath);
          logger.info("Restored backup", {
            backupPath,
            targetPath: entry.targetPath,
          });
        } catch {
          /* no backup */
        }
      }
    } catch {
      /* file doesn't exist */
    }
  }

  /**
   * Deploy a file - creates a symlink or copies the file based on settings.
   * Case is normalized by resolveCaseCorrectPath, so we only deploy to canonical case.
   */
  private async deployFile(
    entry: DeploymentManifestEntry,
    protonSettings: ProtonSettings,
    _modPath: string,
  ): Promise<void> {
    // Deploy to primary target (already has canonical case from resolveCaseCorrectPath)
    await this.deployToTarget(
      entry.sourcePath,
      entry.targetPath,
      protonSettings.useCopyMode,
    );
    // Note: We no longer deploy to alternative case paths since we normalize to canonical case
  }

  /**
   * Deploy a single file to a target path - either copy or symlink based on settings.
   */
  private async deployToTarget(
    sourcePath: string,
    targetPath: string,
    useCopyMode: boolean,
  ): Promise<void> {
    const targetDir = path.dirname(targetPath);
    await fs.mkdir(targetDir, { recursive: true });

    // Handle existing file (backup if original game file)
    try {
      const stat = await fs.lstat(targetPath);
      if (stat.isSymbolicLink()) {
        await fs.unlink(targetPath);
      } else if (stat.isFile()) {
        // Could be an original game file or a previously copied mod file
        // Check if it's our copy by comparing with source
        if (useCopyMode) {
          // In copy mode, check if content is same - if so, skip
          try {
            const sourceStats = await fs.stat(sourcePath);
            if (
              stat.size === sourceStats.size &&
              stat.mtimeMs >= sourceStats.mtimeMs
            ) {
              // Same size and target is newer or equal - likely already deployed
              return;
            }
          } catch {
            /* source doesn't exist, proceed with backup */
          }
        }
        // Original game file - backup it
        const backupPath = targetPath + BACKUP_TAG;
        try {
          await fs.access(backupPath);
          await fs.unlink(targetPath);
        } catch {
          await fs.rename(targetPath, backupPath);
          logger.info("Backed up original file", { targetPath, backupPath });
        }
      }
    } catch {
      /* file doesn't exist */
    }

    // Deploy using copy or symlink based on settings
    if (useCopyMode) {
      await fs.copyFile(sourcePath, targetPath);
      logger.debug("Copied file", { sourcePath, targetPath });
    } else {
      await fs.symlink(sourcePath, targetPath);
      logger.debug("Created symlink", { sourcePath, targetPath });
    }
  }

  /**
   * Diff-based deployment - only modifies changed files
   */
  async deploy(gameId: string, profileId: string): Promise<DeploymentResult> {
    const db = getDatabase();

    // Get game info
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;
    if (!game) {
      throw new Error("Game not found");
    }

    const modPath = game.mod_path as string;
    const protonSettings = this.getProtonSettings();
    logger.info("Starting diff-based deployment", {
      gameId,
      modPath,
      protonSettings,
    });

    // Ensure mod directory exists
    await fs.mkdir(modPath, { recursive: true });

    // Check and install vcruntime if SKSE mods are present
    await vcRuntimeService.ensureVcRuntimeForGame(gameId);

    // Build folder case cache for case-insensitive path resolution on Linux
    // This ensures mods with "scripts/foo.pex" deploy to existing "Scripts" folder
    await this.buildFolderCaseCache(modPath);

    // Build states
    const previousState = await this.loadPreviousState(gameId);
    const desiredState = await this.buildDesiredState(gameId, modPath);

    // Handle empty desired state (all mods disabled)
    if (desiredState.size === 0 && previousState.size > 0) {
      logger.info("No enabled mods - purging deployment");
      await this.purge(gameId);
      return {
        success: true,
        deployedFiles: 0,
        conflicts: [],
        stats: {
          added: 0,
          removed: previousState.size,
          sourceChanged: 0,
          contentChanged: 0,
          unchanged: 0,
        },
      };
    }

    // Compute diff
    const diff = this.computeDiff(previousState, desiredState);

    logger.info("Deployment diff computed", {
      added: diff.added.length,
      removed: diff.removed.length,
      sourceChanged: diff.sourceChanged.length,
      contentChanged: diff.contentChanged.length,
      unchanged: diff.unchanged,
    });

    // Execute removals in parallel
    logger.info("Removing old files", { count: diff.removed.length });
    await parallelLimit(diff.removed, PARALLEL_LIMIT, async (entry) => {
      await this.removeDeployedFile(entry, protonSettings.useCopyMode);
    });

    // Remove files that need re-linking (source or content changed) in parallel
    const toRelink = [...diff.sourceChanged, ...diff.contentChanged];
    const relinkEntries = toRelink
      .map((entry) => previousState.get(entry.targetPath.toLowerCase()))
      .filter((entry): entry is DeploymentManifestEntry => entry !== undefined);

    logger.info("Removing files for re-linking", {
      count: relinkEntries.length,
    });
    await parallelLimit(relinkEntries, PARALLEL_LIMIT, async (entry) => {
      await this.removeDeployedFile(entry, protonSettings.useCopyMode);
    });

    // Deploy files in parallel (copy or symlink based on settings)
    const toDeploy = [
      ...diff.added,
      ...diff.sourceChanged,
      ...diff.contentChanged,
    ];
    logger.info("Deploying files", { count: toDeploy.length });
    await parallelLimit(toDeploy, PARALLEL_LIMIT, async (entry) => {
      try {
        await this.deployFile(entry, protonSettings, modPath);
      } catch (error) {
        logger.error("Failed to deploy file", { entry, error });
      }
    });

    // Update deployment database
    const deploymentId = uuidv4();
    const now = new Date().toISOString();

    // Delete old deployment record
    const oldDeployment = db
      .prepare("SELECT id FROM deployments WHERE game_id = ?")
      .get(gameId) as { id: string } | undefined;
    if (oldDeployment) {
      db.prepare("DELETE FROM deployed_files WHERE deployment_id = ?").run(
        oldDeployment.id,
      );
      db.prepare("DELETE FROM deployments WHERE id = ?").run(oldDeployment.id);
    }

    // Create new deployment record
    db.prepare(
      `
      INSERT INTO deployments (id, game_id, profile_id, deployed_at)
      VALUES (?, ?, ?, ?)
    `,
    ).run(deploymentId, gameId, profileId, now);

    // Record all deployed files with mtime
    const insertDeployedFile = db.prepare(`
      INSERT INTO deployed_files (deployment_id, mod_id, source_path, target_path, mtime)
      VALUES (?, ?, ?, ?, ?)
    `);

    db.transaction(() => {
      for (const [, entry] of desiredState) {
        insertDeployedFile.run(
          deploymentId,
          entry.modId,
          entry.sourcePath,
          entry.targetPath,
          entry.mtime,
        );
      }
    })();

    // Detect conflicts (files provided by multiple mods)
    const conflicts: ModConflict[] = [];
    const fileOwnership: Record<
      string,
      Array<{ modId: string; modName: string; loadOrder: number }>
    > = {};

    const mods = db
      .prepare(
        "SELECT * FROM mods WHERE game_id = ? AND enabled = 1 ORDER BY load_order",
      )
      .all(gameId) as Record<string, unknown>[];

    for (const mod of mods) {
      const modFiles = db
        .prepare("SELECT * FROM mod_files WHERE mod_id = ?")
        .all(mod.id as string) as Record<string, unknown>[];

      for (const file of modFiles) {
        const relativePath = file.relative_path as string;
        if (!fileOwnership[relativePath]) {
          fileOwnership[relativePath] = [];
        }
        fileOwnership[relativePath].push({
          modId: mod.id as string,
          modName: mod.name as string,
          loadOrder: mod.load_order as number,
        });
      }
    }

    for (const [relativePath, modInfos] of Object.entries(fileOwnership)) {
      if (modInfos.length > 1) {
        // Sort by load order descending (highest load order wins)
        modInfos.sort((a, b) => b.loadOrder - a.loadOrder);
        conflicts.push({
          filePath: relativePath,
          mods: modInfos,
          winner: modInfos[0].modId,
        });
      }
    }

    // Handle plugin management for Bethesda games
    const steamAppId = game.steam_app_id as string;
    const protonPrefix = game.proton_prefix as string | null;
    const deployedFiles = Array.from(desiredState.values()).map((e) => ({
      source: e.sourcePath,
      target: e.targetPath,
      modId: e.modId,
    }));
    await this.managePlugins(steamAppId, protonPrefix, deployedFiles);

    // Clean up empty directories from removals
    await this.cleanEmptyDirs(modPath);

    logger.info("Deployment complete", {
      deployedFiles: desiredState.size,
      conflicts: conflicts.length,
      stats: {
        added: diff.added.length,
        removed: diff.removed.length,
        sourceChanged: diff.sourceChanged.length,
        contentChanged: diff.contentChanged.length,
        unchanged: diff.unchanged,
      },
    });

    return {
      success: true,
      deployedFiles: desiredState.size,
      conflicts,
      stats: {
        added: diff.added.length,
        removed: diff.removed.length,
        sourceChanged: diff.sourceChanged.length,
        contentChanged: diff.contentChanged.length,
        unchanged: diff.unchanged,
      },
    };
  }

  async purge(gameId: string): Promise<void> {
    const db = getDatabase();

    // Get game info for plugin management
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;

    // Get proton settings to know if we're in copy mode
    const protonSettings = this.getProtonSettings();

    // Get existing deployment
    const deployment = db
      .prepare("SELECT * FROM deployments WHERE game_id = ?")
      .get(gameId) as Record<string, unknown> | undefined;

    if (!deployment) {
      logger.info("No deployment to purge");
      return;
    }

    const deploymentId = deployment.id as string;

    // Get deployed files
    const deployedFiles = db
      .prepare("SELECT * FROM deployed_files WHERE deployment_id = ?")
      .all(deploymentId) as Record<string, unknown>[];

    logger.info("Purging deployment", {
      fileCount: deployedFiles.length,
      useCopyMode: protonSettings.useCopyMode,
    });

    // Collect plugin files for removal from Plugins.txt
    const gameMapping = game
      ? getGameMapping(game.steam_app_id as string)
      : null;
    const pluginFiles: string[] = [];
    if (gameMapping?.pluginExtensions) {
      for (const file of deployedFiles) {
        const filename = path.basename(file.target_path as string);
        if (
          gameMapping.pluginExtensions.some((ext) =>
            filename.toLowerCase().endsWith(ext.toLowerCase()),
          )
        ) {
          pluginFiles.push(filename);
        }
      }
    }

    // Remove deployed files (symlinks or copies) and restore backups - in parallel
    await parallelLimit(deployedFiles, PARALLEL_LIMIT, async (file) => {
      const targetPath = file.target_path as string;
      const backupPath = targetPath + BACKUP_TAG;

      try {
        const stat = await fs.lstat(targetPath);
        const isSymlink = stat.isSymbolicLink();
        const isFile = stat.isFile() && !isSymlink;

        // Remove if it's a symlink OR a regular file in copy mode
        if (isSymlink || (isFile && protonSettings.useCopyMode)) {
          await fs.unlink(targetPath);
          logger.debug("Removed deployed file", {
            targetPath,
            type: isSymlink ? "symlink" : "copy",
          });

          // Check if there's a backup to restore
          try {
            await fs.access(backupPath);
            await fs.rename(backupPath, targetPath);
            logger.debug("Restored backup", { backupPath, targetPath });
          } catch {
            // No backup to restore, that's fine
          }
        }
      } catch {
        // File doesn't exist, check if there's an orphaned backup
        try {
          await fs.access(backupPath);
          await fs.rename(backupPath, targetPath);
          logger.debug("Restored orphaned backup", { backupPath, targetPath });
        } catch {
          // No backup either, that's fine
        }
      }
    });

    // Clean up empty directories
    if (game) {
      await this.cleanEmptyDirs(game.mod_path as string);
    }

    // Remove plugins from Plugins.txt
    if (game && pluginFiles.length > 0) {
      await this.removePluginsFromFile(
        game.steam_app_id as string,
        game.proton_prefix as string | null,
        pluginFiles,
      );
    }

    // Remove deployment record
    db.prepare("DELETE FROM deployed_files WHERE deployment_id = ?").run(
      deploymentId,
    );
    db.prepare("DELETE FROM deployments WHERE id = ?").run(deploymentId);

    logger.info("Purge complete");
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
   * Get the Plugins.txt path for a game
   */
  private getPluginsFilePath(
    steamAppId: string,
    protonPrefix: string | null,
  ): string | null {
    const gameMapping = getGameMapping(steamAppId);
    if (!gameMapping?.pluginPath || !protonPrefix) {
      return null;
    }

    return path.join(
      protonPrefix,
      "drive_c/users/steamuser/AppData/Local",
      gameMapping.pluginPath,
      "Plugins.txt",
    );
  }

  /**
   * Manage plugins in Plugins.txt for Bethesda games
   * Now also tracks plugins in the database for user control
   */
  private async managePlugins(
    steamAppId: string,
    protonPrefix: string | null,
    deployedFiles: { source: string; target: string; modId: string }[],
  ): Promise<string[]> {
    const db = getDatabase();
    const gameMapping = getGameMapping(steamAppId);
    if (!gameMapping?.pluginExtensions || !protonPrefix) {
      return [];
    }

    // Get the game ID and install path from steamAppId
    const game = db
      .prepare("SELECT id, install_path FROM games WHERE steam_app_id = ?")
      .get(steamAppId) as { id: string; install_path: string } | undefined;
    if (!game) {
      return [];
    }
    const gameId = game.id;
    const dataFolder = path.join(
      game.install_path,
      gameMapping.modPaths[0]?.path || "Data",
    );

    const pluginsFile = this.getPluginsFilePath(steamAppId, protonPrefix);
    if (!pluginsFile) {
      return [];
    }

    // Find all plugin files in deployed files with their mod IDs
    const pluginFiles = deployedFiles
      .filter((f) =>
        gameMapping.pluginExtensions!.some((ext) =>
          f.target.toLowerCase().endsWith(ext.toLowerCase()),
        ),
      )
      .map((f) => ({
        filename: path.basename(f.target),
        fullPath: f.target,
        modId: f.modId,
        isMaster: f.target.toLowerCase().endsWith(".esm"),
        masters: [] as string[],
      }));

    if (pluginFiles.length === 0) {
      return [];
    }

    logger.info("Managing plugins", { pluginsFile, count: pluginFiles.length });

    // Parse master dependencies for each deployed plugin
    const allRequiredMasters = new Set<string>();
    for (const plugin of pluginFiles) {
      try {
        const masters = await parsePluginMasters(plugin.fullPath);
        plugin.masters = masters;
        for (const master of masters) {
          allRequiredMasters.add(master.toLowerCase());
        }
      } catch (error) {
        logger.debug("Failed to parse plugin", {
          filename: plugin.filename,
          error,
        });
      }
    }

    // Base game ESMs that must always be loaded first in this exact order
    const baseGameMasters = [
      "Skyrim.esm",
      "Update.esm",
      "Dawnguard.esm",
      "HearthFires.esm",
      "Dragonborn.esm",
    ];
    const baseGameMastersLower = new Set(
      baseGameMasters.map((m) => m.toLowerCase()),
    );

    // Check for required masters that exist in Data folder but aren't in deployed files
    // This handles CC content and other pre-existing plugins
    const deployedLower = new Set(
      pluginFiles.map((p) => p.filename.toLowerCase()),
    );
    const missingMasters: Array<{ filename: string; fullPath: string }> = [];

    for (const requiredMaster of allRequiredMasters) {
      // Skip base game masters and already deployed plugins
      if (
        baseGameMastersLower.has(requiredMaster) ||
        deployedLower.has(requiredMaster)
      ) {
        continue;
      }

      // Look for the master in the Data folder (case-insensitive)
      try {
        const files = await fs.readdir(dataFolder);
        const match = files.find((f) => f.toLowerCase() === requiredMaster);
        if (match) {
          const fullPath = path.join(dataFolder, match);
          const stat = await fs.stat(fullPath);
          if (stat.isFile()) {
            missingMasters.push({ filename: match, fullPath });
            logger.info("Found required master in Data folder", {
              master: match,
            });
          }
        }
      } catch {
        // Data folder doesn't exist or can't be read
      }
    }

    // Parse masters for the newly found plugins too
    for (const master of missingMasters) {
      try {
        const masters = await parsePluginMasters(master.fullPath);
        pluginFiles.push({
          filename: master.filename,
          fullPath: master.fullPath,
          modId: null as unknown as string, // Base game / CC content
          isMaster: master.filename.toLowerCase().endsWith(".esm"),
          masters,
        });
      } catch {
        pluginFiles.push({
          filename: master.filename,
          fullPath: master.fullPath,
          modId: null as unknown as string,
          isMaster: master.filename.toLowerCase().endsWith(".esm"),
          masters: [],
        });
      }
    }

    // Get existing plugins from database
    const existingDbPlugins = db
      .prepare(
        "SELECT filename, enabled, load_order FROM plugins WHERE game_id = ?",
      )
      .all(gameId) as Array<{
      filename: string;
      enabled: number;
      load_order: number;
    }>;

    const existingDbMap = new Map(
      existingDbPlugins.map((p) => [p.filename.toLowerCase(), p]),
    );
    const existingOrderMap = new Map(
      existingDbPlugins.map((p) => [p.filename.toLowerCase(), p.load_order]),
    );

    // Get max load order for new plugins
    const maxOrder = db
      .prepare(
        "SELECT MAX(load_order) as max_order FROM plugins WHERE game_id = ?",
      )
      .get(gameId) as { max_order: number | null };
    let nextOrder = (maxOrder.max_order ?? -1) + 1;

    // Upsert plugins to database - preserve existing enabled state
    const upsertStmt = db.prepare(`
      INSERT INTO plugins (game_id, filename, mod_id, enabled, load_order, is_master)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(game_id, filename) DO UPDATE SET
        mod_id = COALESCE(excluded.mod_id, plugins.mod_id),
        is_master = excluded.is_master
    `);

    // Get set of deployed plugin filenames (lowercase for comparison)
    const deployedPluginNames = new Set(
      pluginFiles.map((p) => p.filename.toLowerCase()),
    );

    // Get all mods that are currently enabled in deployment
    const enabledMods = db
      .prepare(
        `
        SELECT DISTINCT m.id
        FROM mods m
        WHERE m.game_id = ? AND m.enabled = 1
      `,
      )
      .all(gameId) as Array<{ id: string }>;
    const enabledModIds = new Set(enabledMods.map((m) => m.id));

    db.transaction(() => {
      for (const plugin of pluginFiles) {
        const existing = existingDbMap.get(plugin.filename.toLowerCase());
        if (existing) {
          // Update mod_id and is_master, keep enabled state and load_order
          upsertStmt.run(
            gameId,
            plugin.filename,
            plugin.modId,
            existing.enabled,
            existing.load_order,
            plugin.isMaster ? 1 : 0,
          );
        } else {
          // New plugin - enable by default (especially important for required masters)
          upsertStmt.run(
            gameId,
            plugin.filename,
            plugin.modId,
            1, // enabled by default
            nextOrder++,
            plugin.isMaster ? 1 : 0,
          );
          logger.info("Auto-enabled new plugin", { filename: plugin.filename });
        }
      }

      // Disable plugins from mods that are no longer deployed
      // But keep base game plugins (mod_id is NULL) enabled
      for (const lowerFilename of existingDbMap.keys()) {
        if (!deployedPluginNames.has(lowerFilename)) {
          // This plugin is not in current deployment
          // Get the plugin's mod_id from database
          const pluginRecord = db
            .prepare(
              "SELECT mod_id FROM plugins WHERE game_id = ? AND LOWER(filename) = ?",
            )
            .get(gameId, lowerFilename) as
            | { mod_id: string | null }
            | undefined;

          if (pluginRecord?.mod_id && !enabledModIds.has(pluginRecord.mod_id)) {
            // Plugin belongs to a disabled mod - disable the plugin
            db.prepare(
              "UPDATE plugins SET enabled = 0 WHERE game_id = ? AND LOWER(filename) = ?",
            ).run(gameId, lowerFilename);
            logger.info("Disabled plugin from removed mod", {
              filename: lowerFilename,
            });
          }
        }
      }
    })();

    // Read current enabled state from database and write to Plugins.txt
    const allPlugins = db
      .prepare(
        "SELECT filename, enabled, load_order FROM plugins WHERE game_id = ? ORDER BY load_order, filename",
      )
      .all(gameId) as Array<{
      filename: string;
      enabled: number;
      load_order: number;
    }>;

    // Separate base game masters from other plugins
    const basePlugins: Array<{ filename: string; enabled: number }> = [];
    const otherPluginsDb: Array<{
      filename: string;
      enabled: number;
      load_order: number;
    }> = [];

    for (const plugin of allPlugins) {
      const isBaseMaster = baseGameMasters.some(
        (master) => master.toLowerCase() === plugin.filename.toLowerCase(),
      );
      if (isBaseMaster) {
        basePlugins.push(plugin);
      } else {
        otherPluginsDb.push(plugin);
      }
    }

    // Sort base plugins in the correct order
    basePlugins.sort((a, b) => {
      const aIndex = baseGameMasters.findIndex(
        (m) => m.toLowerCase() === a.filename.toLowerCase(),
      );
      const bIndex = baseGameMasters.findIndex(
        (m) => m.toLowerCase() === b.filename.toLowerCase(),
      );
      return aIndex - bIndex;
    });

    // Sort non-base plugins by dependency order
    const pluginsWithMasters = pluginFiles
      .filter((p) => !baseGameMastersLower.has(p.filename.toLowerCase()))
      .map((p) => ({ filename: p.filename, masters: p.masters }));

    const sortedOrder = sortPluginsByDependency(
      pluginsWithMasters,
      existingOrderMap,
    );
    const sortedOrderMap = new Map(
      sortedOrder.map((f, i) => [f.toLowerCase(), i]),
    );

    // Sort other plugins by dependency order, keeping enabled state
    const otherPlugins = otherPluginsDb.sort((a, b) => {
      const aOrder =
        sortedOrderMap.get(a.filename.toLowerCase()) ?? a.load_order;
      const bOrder =
        sortedOrderMap.get(b.filename.toLowerCase()) ?? b.load_order;
      return aOrder - bOrder;
    });

    // Update load_order in database to match sorted order
    const updateOrderStmt = db.prepare(
      "UPDATE plugins SET load_order = ? WHERE game_id = ? AND LOWER(filename) = ?",
    );
    db.transaction(() => {
      let order = 0;
      for (const plugin of otherPlugins) {
        updateOrderStmt.run(order++, gameId, plugin.filename.toLowerCase());
      }
    })();

    // Ensure directory exists
    await fs.mkdir(path.dirname(pluginsFile), { recursive: true });

    // Build Plugins.txt content from database state
    const outputLines: string[] = [];
    outputLines.push(
      "# This file is used by Skyrim to keep track of your downloaded content.",
    );
    outputLines.push("# Please do not modify this file.");

    // Write base game masters first (always enabled)
    for (const plugin of basePlugins) {
      outputLines.push(`*${plugin.filename}`);
    }

    // Then write other plugins in dependency-sorted order
    for (const plugin of otherPlugins) {
      if (plugin.enabled) {
        outputLines.push(`*${plugin.filename}`);
      } else {
        outputLines.push(plugin.filename);
      }
    }

    // Make file writable if it exists and is read-only
    try {
      await fs.chmod(pluginsFile, 0o644);
    } catch {
      // File might not exist yet
    }

    // Write updated plugins.txt
    await fs.writeFile(pluginsFile, outputLines.join("\n") + "\n", "utf-8");

    // Make file read-only to prevent game from overwriting it
    await fs.chmod(pluginsFile, 0o444);

    const enabledCount = allPlugins.filter((p) => p.enabled).length;
    logger.info("Updated Plugins.txt (set read-only)", {
      total: allPlugins.length,
      enabled: enabledCount,
      autoEnabledMasters: missingMasters.length,
    });

    return pluginFiles.map((p) => p.filename);
  }

  /**
   * Remove plugins from Plugins.txt during purge
   */
  private async removePluginsFromFile(
    steamAppId: string,
    protonPrefix: string | null,
    pluginNames: string[],
  ): Promise<void> {
    if (pluginNames.length === 0) return;

    const pluginsFile = this.getPluginsFilePath(steamAppId, protonPrefix);
    if (!pluginsFile) return;

    try {
      // Make file writable if it's read-only
      try {
        await fs.chmod(pluginsFile, 0o644);
      } catch {
        // File might not exist
      }

      const content = await fs.readFile(pluginsFile, "utf-8");
      const lines = content.split("\n");
      const pluginNamesLower = new Set(pluginNames.map((p) => p.toLowerCase()));

      const outputLines = lines.filter((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return true;
        const pluginName = trimmed.startsWith("*") ? trimmed.slice(1) : trimmed;
        return !pluginNamesLower.has(pluginName.toLowerCase());
      });

      await fs.writeFile(pluginsFile, outputLines.join("\n"), "utf-8");

      // Make file read-only again
      await fs.chmod(pluginsFile, 0o444);

      logger.info("Removed plugins from Plugins.txt", {
        count: pluginNames.length,
      });
    } catch {
      // File doesn't exist or can't be read
    }
  }

  /**
   * Repair a game's mod folder by:
   * 1. Removing all broken symlinks
   * 2. Restoring all .vortex_backup files
   * 3. Cleaning up empty directories
   * 4. Clearing deployment records
   *
   * Use this to recover from a broken state (e.g., mods manually deleted)
   */
  async repair(
    gameId: string,
  ): Promise<{ brokenLinksRemoved: number; backupsRestored: number }> {
    const db = getDatabase();

    // Get game info
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;
    if (!game) {
      throw new Error("Game not found");
    }

    const modPath = game.mod_path as string;
    logger.info("Starting repair", { gameId, modPath });

    let brokenLinksRemoved = 0;
    let backupsRestored = 0;

    // Recursively scan the mod folder
    const processDir = async (dirPath: string): Promise<void> => {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });

        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);

          if (entry.isDirectory()) {
            await processDir(fullPath);
          } else if (entry.isSymbolicLink()) {
            // Check if symlink target exists
            try {
              await fs.stat(fullPath); // This follows the symlink
            } catch {
              // Broken symlink - remove it
              await fs.unlink(fullPath);
              brokenLinksRemoved++;
              logger.info("Removed broken symlink", { path: fullPath });

              // Check if there's a backup to restore
              const backupPath = fullPath + BACKUP_TAG;
              try {
                await fs.access(backupPath);
                await fs.rename(backupPath, fullPath);
                backupsRestored++;
                logger.info("Restored backup after removing broken symlink", {
                  path: fullPath,
                });
              } catch {
                // No backup, that's fine
              }
            }
          } else if (entry.name.endsWith(BACKUP_TAG)) {
            // This is a backup file - check if original exists
            const originalPath = fullPath.slice(0, -BACKUP_TAG.length);
            try {
              await fs.access(originalPath);
              // Original exists, leave backup alone
            } catch {
              // Original doesn't exist, restore backup
              await fs.rename(fullPath, originalPath);
              backupsRestored++;
              logger.info("Restored orphaned backup", {
                backup: fullPath,
                restored: originalPath,
              });
            }
          }
        }
      } catch (error) {
        logger.warn("Error processing directory during repair", {
          dirPath,
          error,
        });
      }
    };

    await processDir(modPath);

    // Clean up empty directories
    await this.cleanEmptyDirs(modPath);

    // Clear deployment records since state may be inconsistent
    const deployment = db
      .prepare("SELECT id FROM deployments WHERE game_id = ?")
      .get(gameId) as { id: string } | undefined;

    if (deployment) {
      db.prepare("DELETE FROM deployed_files WHERE deployment_id = ?").run(
        deployment.id,
      );
      db.prepare("DELETE FROM deployments WHERE id = ?").run(deployment.id);
      logger.info("Cleared deployment records");
    }

    logger.info("Repair complete", { brokenLinksRemoved, backupsRestored });

    return { brokenLinksRemoved, backupsRestored };
  }

  /**
   * Get all plugins for a game from the database
   */
  getPluginsForGame(gameId: string): PluginInfo[] {
    const db = getDatabase();

    // Get game to find steam_app_id
    const game = db
      .prepare("SELECT steam_app_id FROM games WHERE id = ?")
      .get(gameId) as { steam_app_id: string } | undefined;
    if (!game) {
      return [];
    }

    // Get plugins with mod names
    const plugins = db
      .prepare(
        `
        SELECT p.*, m.name as mod_name
        FROM plugins p
        LEFT JOIN mods m ON p.mod_id = m.id
        WHERE p.game_id = ?
        ORDER BY p.load_order, p.filename
      `,
      )
      .all(gameId) as Array<{
      id: number;
      game_id: string;
      filename: string;
      mod_id: string | null;
      enabled: number;
      load_order: number;
      is_master: number;
      mod_name: string | null;
    }>;

    return plugins.map((p) => ({
      filename: p.filename,
      modId: p.mod_id,
      modName: p.mod_name || undefined,
      enabled: p.enabled === 1,
      loadOrder: p.load_order,
      isMaster: p.is_master === 1,
      extension: path.extname(p.filename).toLowerCase(),
    }));
  }

  /**
   * Set a plugin's enabled state
   */
  setPluginEnabled(gameId: string, filename: string, enabled: boolean): void {
    const db = getDatabase();

    const result = db
      .prepare(
        "UPDATE plugins SET enabled = ? WHERE game_id = ? AND filename = ? COLLATE NOCASE",
      )
      .run(enabled ? 1 : 0, gameId, filename);

    if (result.changes === 0) {
      logger.warn("Plugin not found", { gameId, filename });
    } else {
      logger.info("Plugin enabled state updated", {
        gameId,
        filename,
        enabled,
      });
    }
  }

  /**
   * Set multiple plugins' enabled states at once
   */
  setPluginsEnabled(
    gameId: string,
    plugins: Array<{ filename: string; enabled: boolean }>,
  ): void {
    const db = getDatabase();

    const stmt = db.prepare(
      "UPDATE plugins SET enabled = ? WHERE game_id = ? AND filename = ? COLLATE NOCASE",
    );

    db.transaction(() => {
      for (const plugin of plugins) {
        stmt.run(plugin.enabled ? 1 : 0, gameId, plugin.filename);
      }
    })();

    logger.info("Plugins enabled states updated", {
      gameId,
      count: plugins.length,
    });
  }

  /**
   * Update plugin load order
   */
  setPluginLoadOrder(gameId: string, filenames: string[]): void {
    const db = getDatabase();

    const stmt = db.prepare(
      "UPDATE plugins SET load_order = ? WHERE game_id = ? AND filename = ? COLLATE NOCASE",
    );

    db.transaction(() => {
      for (let i = 0; i < filenames.length; i++) {
        stmt.run(i, gameId, filenames[i]);
      }
    })();

    logger.info("Plugin load order updated", {
      gameId,
      count: filenames.length,
    });
  }

  /**
   * Write enabled plugins to Plugins.txt
   * Call this after changing plugin enabled state or load order
   */
  async syncPluginsToFile(gameId: string): Promise<void> {
    const db = getDatabase();

    // Get game info
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;
    if (!game) {
      throw new Error("Game not found");
    }

    const steamAppId = game.steam_app_id as string;
    const protonPrefix = game.proton_prefix as string | null;

    const pluginsFile = this.getPluginsFilePath(steamAppId, protonPrefix);
    if (!pluginsFile) {
      logger.info("No plugin file path for this game");
      return;
    }

    // Get all plugins from database ordered by load_order
    const plugins = db
      .prepare(
        "SELECT filename, enabled FROM plugins WHERE game_id = ? ORDER BY load_order, filename",
      )
      .all(gameId) as Array<{ filename: string; enabled: number }>;

    if (plugins.length === 0) {
      logger.info("No plugins to sync");
      return;
    }

    // Base game ESMs that must always be loaded first in this exact order
    const baseGameMasters = [
      "Skyrim.esm",
      "Update.esm",
      "Dawnguard.esm",
      "HearthFires.esm",
      "Dragonborn.esm",
    ];

    // Separate base game masters from other plugins
    const basePlugins: Array<{ filename: string; enabled: number }> = [];
    const otherPlugins: Array<{ filename: string; enabled: number }> = [];

    for (const plugin of plugins) {
      const isBaseMaster = baseGameMasters.some(
        (master) => master.toLowerCase() === plugin.filename.toLowerCase(),
      );
      if (isBaseMaster) {
        basePlugins.push(plugin);
      } else {
        otherPlugins.push(plugin);
      }
    }

    // Sort base plugins in the correct order
    basePlugins.sort((a, b) => {
      const aIndex = baseGameMasters.findIndex(
        (m) => m.toLowerCase() === a.filename.toLowerCase(),
      );
      const bIndex = baseGameMasters.findIndex(
        (m) => m.toLowerCase() === b.filename.toLowerCase(),
      );
      return aIndex - bIndex;
    });

    // Build Plugins.txt content
    const outputLines: string[] = [];
    outputLines.push(
      "# This file is used by Skyrim to keep track of your downloaded content.",
    );
    outputLines.push("# Please do not modify this file.");

    // Write base game masters first (always enabled)
    for (const plugin of basePlugins) {
      outputLines.push(`*${plugin.filename}`);
    }

    // Then write other plugins
    for (const plugin of otherPlugins) {
      if (plugin.enabled) {
        outputLines.push(`*${plugin.filename}`);
      } else {
        outputLines.push(plugin.filename);
      }
    }

    // Ensure directory exists
    await fs.mkdir(path.dirname(pluginsFile), { recursive: true });

    // Make file writable if it exists and is read-only
    try {
      await fs.chmod(pluginsFile, 0o644);
    } catch {
      // File might not exist yet
    }

    // Write file
    await fs.writeFile(pluginsFile, outputLines.join("\n") + "\n", "utf-8");

    // Make file read-only to prevent game from overwriting it
    await fs.chmod(pluginsFile, 0o444);

    logger.info("Synced plugins to file (set read-only)", {
      pluginsFile,
      total: plugins.length,
      enabled: plugins.filter((p) => p.enabled).length,
    });
  }

  /**
   * Scan the game's Data folder for all plugin files and sync with database
   * This is useful for discovering plugins from base game or manually installed mods
   */
  async scanAndSyncPlugins(
    gameId: string,
  ): Promise<{ added: number; removed: number }> {
    const db = getDatabase();

    // Get game info
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;
    if (!game) {
      throw new Error("Game not found");
    }

    const steamAppId = game.steam_app_id as string;
    const modPath = game.mod_path as string;
    const gameMapping = getGameMapping(steamAppId);

    if (!gameMapping?.pluginExtensions) {
      return { added: 0, removed: 0 };
    }

    // Read existing Plugins.txt to get enabled state
    const protonPrefix = game.proton_prefix as string | null;
    const pluginsFile = this.getPluginsFilePath(steamAppId, protonPrefix);
    const enabledPlugins = new Set<string>();

    if (pluginsFile) {
      try {
        const content = await fs.readFile(pluginsFile, "utf-8");
        for (const line of content.split("\n")) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith("#")) {
            if (trimmed.startsWith("*")) {
              enabledPlugins.add(trimmed.slice(1).toLowerCase());
            }
          }
        }
      } catch {
        /* File doesn't exist */
      }
    }

    // Scan Data folder for plugin files
    const foundPlugins = new Map<
      string,
      { filename: string; isMaster: boolean }
    >();

    try {
      const entries = await fs.readdir(modPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() || entry.isSymbolicLink()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (gameMapping.pluginExtensions.includes(ext)) {
            foundPlugins.set(entry.name.toLowerCase(), {
              filename: entry.name,
              isMaster: ext === ".esm",
            });
          }
        }
      }
    } catch {
      logger.warn("Could not scan mod path", { modPath });
    }

    // Get existing plugins from database
    const existingPlugins = db
      .prepare("SELECT filename, mod_id FROM plugins WHERE game_id = ?")
      .all(gameId) as Array<{ filename: string; mod_id: string | null }>;

    const existingSet = new Set(
      existingPlugins.map((p) => p.filename.toLowerCase()),
    );

    // Get deployed files to map plugins to mods
    const deployment = db
      .prepare("SELECT id FROM deployments WHERE game_id = ?")
      .get(gameId) as { id: string } | undefined;

    const pluginToMod = new Map<string, string>();
    if (deployment) {
      const deployedPlugins = db
        .prepare(
          `
          SELECT df.mod_id, df.target_path
          FROM deployed_files df
          WHERE df.deployment_id = ?
        `,
        )
        .all(deployment.id) as Array<{ mod_id: string; target_path: string }>;

      for (const dp of deployedPlugins) {
        const filename = path.basename(dp.target_path);
        const ext = path.extname(filename).toLowerCase();
        if (gameMapping.pluginExtensions.includes(ext)) {
          pluginToMod.set(filename.toLowerCase(), dp.mod_id);
        }
      }
    }

    let added = 0;
    let removed = 0;

    // Add new plugins
    const insertStmt = db.prepare(`
      INSERT OR REPLACE INTO plugins (game_id, filename, mod_id, enabled, load_order, is_master)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // Get max load order
    const maxOrder = db
      .prepare(
        "SELECT MAX(load_order) as max_order FROM plugins WHERE game_id = ?",
      )
      .get(gameId) as { max_order: number | null };
    let nextOrder = (maxOrder.max_order ?? -1) + 1;

    db.transaction(() => {
      for (const [lowerFilename, info] of foundPlugins) {
        if (!existingSet.has(lowerFilename)) {
          const modId = pluginToMod.get(lowerFilename) || null;
          const isEnabled = enabledPlugins.has(lowerFilename);
          insertStmt.run(
            gameId,
            info.filename,
            modId,
            isEnabled ? 1 : 0,
            nextOrder++,
            info.isMaster ? 1 : 0,
          );
          added++;
        }
      }

      // Remove plugins that no longer exist in the Data folder
      for (const existing of existingPlugins) {
        if (!foundPlugins.has(existing.filename.toLowerCase())) {
          db.prepare(
            "DELETE FROM plugins WHERE game_id = ? AND filename = ? COLLATE NOCASE",
          ).run(gameId, existing.filename);
          removed++;
        }
      }
    })();

    logger.info("Plugin scan complete", {
      gameId,
      added,
      removed,
      total: foundPlugins.size,
    });

    return { added, removed };
  }
}

export const deploymentManager = new DeploymentManager();
