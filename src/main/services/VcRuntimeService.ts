import fs from "fs/promises";
import path from "path";
import { logger } from "../utils/logger";

import { getDatabase } from "../database";
import { DEFAULT_SETTINGS } from "@shared/constants";

// Alternative: Direct DLL from a trusted source (we'll copy from existing Wine installation if available)

// Most Proton prefixes already have this DLL from other games

export class VcRuntimeService {
  /**
   * Check if proton auto-install vcruntime setting is enabled
   */
  private isAutoInstallEnabled(): boolean {
    const db = getDatabase();
    const row = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("proton.autoInstallVcruntime") as { value: string } | undefined;
    if (row) {
      try {
        return JSON.parse(row.value) as boolean;
      } catch {
        return DEFAULT_SETTINGS.proton.autoInstallVcruntime;
      }
    }
    return DEFAULT_SETTINGS.proton.autoInstallVcruntime;
  }

  /**
   * Detect if the game has SKSE installed (based on installed mods)
   */
  async hasSkseMods(gameId: string): Promise<boolean> {
    const db = getDatabase();

    // Check if any enabled mod has SKSE-related files
    const mods = db
      .prepare(
        "SELECT id, staging_path FROM mods WHERE game_id = ? AND enabled = 1",
      )
      .all(gameId) as { id: string; staging_path: string }[];

    for (const mod of mods) {
      const modFiles = db
        .prepare("SELECT relative_path FROM mod_files WHERE mod_id = ?")
        .all(mod.id) as { relative_path: string }[];

      for (const file of modFiles) {
        const relativePath = file.relative_path.toLowerCase();
        // Check for SKSE plugin files or SKSE scripts
        if (
          relativePath.includes("skse") ||
          (relativePath.endsWith(".dll") && relativePath.includes("plugins")) ||
          relativePath.includes("skse_loader") ||
          relativePath.includes("skse64_loader")
        ) {
          logger.info("SKSE mod detected", {
            modId: mod.id,
            file: file.relative_path,
          });
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Get the vcruntime140.dll path in the Proton prefix
   */
  private getVcRuntimePath(protonPrefix: string): string {
    return path.join(protonPrefix, "drive_c/windows/system32/vcruntime140.dll");
  }

  /**
   * Check if vcruntime140.dll exists in the Proton prefix
   */
  async hasVcRuntime(protonPrefix: string): Promise<boolean> {
    const vcRuntimePath = this.getVcRuntimePath(protonPrefix);
    try {
      await fs.access(vcRuntimePath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Find vcruntime140.dll from Steam's Proton redistributables or other Proton prefixes
   */
  private async findExistingVcRuntime(): Promise<string | null> {
    const searchPaths = [
      // Common Steam Proton redistributable locations
      "/home/" +
        process.env.USER +
        "/.steam/steam/steamapps/common/Steamworks Shared/_CommonRedist/vcredist/2019/vcruntime140.dll",
      "/home/" +
        process.env.USER +
        "/.local/share/Steam/steamapps/common/Steamworks Shared/_CommonRedist/vcredist/2019/vcruntime140.dll",
      "/home/" +
        process.env.USER +
        "/.steam/steam/steamapps/common/Steamworks Shared/_CommonRedist/vcredist/2022/vcruntime140.dll",
      "/home/" +
        process.env.USER +
        "/.local/share/Steam/steamapps/common/Steamworks Shared/_CommonRedist/vcredist/2022/vcruntime140.dll",
      // Proton GE redistributables
      "/home/" +
        process.env.USER +
        "/.steam/root/compatibilitytools.d/GE-Proton*/files/lib64/wine/x86_64-windows/vcruntime140.dll",
    ];

    // Also search other Proton prefixes for the DLL
    const steamCompatDataPaths = [
      "/home/" + process.env.USER + "/.steam/steam/steamapps/compatdata",
      "/home/" + process.env.USER + "/.local/share/Steam/steamapps/compatdata",
    ];

    for (const searchPath of searchPaths) {
      try {
        await fs.access(searchPath);
        logger.info("Found vcruntime140.dll", { path: searchPath });
        return searchPath;
      } catch {
        // Not found at this path
      }
    }

    // Search existing Proton prefixes
    for (const compatDataPath of steamCompatDataPaths) {
      try {
        const entries = await fs.readdir(compatDataPath);
        for (const entry of entries.slice(0, 20)) {
          // Limit to first 20 prefixes to avoid scanning too many
          const vcPath = path.join(
            compatDataPath,
            entry,
            "pfx/drive_c/windows/system32/vcruntime140.dll",
          );
          try {
            await fs.access(vcPath);
            logger.info("Found vcruntime140.dll in Proton prefix", {
              path: vcPath,
            });
            return vcPath;
          } catch {
            // Not in this prefix
          }
        }
      } catch {
        // Can't read compatdata directory
      }
    }

    return null;
  }

  /**
   * Install vcruntime140.dll to the Proton prefix by copying from an existing installation
   */
  async installVcRuntime(protonPrefix: string): Promise<boolean> {
    const targetPath = this.getVcRuntimePath(protonPrefix);

    // First check if it already exists
    if (await this.hasVcRuntime(protonPrefix)) {
      logger.info("vcruntime140.dll already exists", { path: targetPath });
      return true;
    }

    // Find an existing vcruntime140.dll to copy
    const sourcePath = await this.findExistingVcRuntime();
    if (!sourcePath) {
      logger.warn(
        "Could not find vcruntime140.dll to copy - SKSE mods may not work",
      );
      return false;
    }

    // Ensure target directory exists
    await fs.mkdir(path.dirname(targetPath), { recursive: true });

    // Copy the DLL
    try {
      await fs.copyFile(sourcePath, targetPath);
      logger.info("Installed vcruntime140.dll", {
        source: sourcePath,
        target: targetPath,
      });
      return true;
    } catch (error) {
      logger.error("Failed to install vcruntime140.dll", { error });
      return false;
    }
  }

  /**
   * Check and install vcruntime for a game if needed
   * Called during deployment if SKSE mods are detected
   */
  async ensureVcRuntimeForGame(gameId: string): Promise<boolean> {
    // Check if auto-install is enabled
    if (!this.isAutoInstallEnabled()) {
      logger.debug("vcruntime auto-install is disabled");
      return true;
    }

    const db = getDatabase();
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;

    if (!game) {
      return false;
    }

    const protonPrefix = game.proton_prefix as string | null;
    if (!protonPrefix) {
      logger.debug("No Proton prefix for game, skipping vcruntime check");
      return true;
    }

    // Check if this game has SKSE mods
    const hasSKSE = await this.hasSkseMods(gameId);
    if (!hasSKSE) {
      logger.debug("No SKSE mods detected, skipping vcruntime install");
      return true;
    }

    // Install vcruntime if needed
    return this.installVcRuntime(protonPrefix);
  }
}

export const vcRuntimeService = new VcRuntimeService();
