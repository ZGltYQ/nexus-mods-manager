import { ipcMain, shell, dialog, BrowserWindow } from "electron";
import { app } from "electron";
import { getAppPaths } from "../utils/paths";
import { logger } from "../utils/logger";
import { steamDetector } from "../services/SteamDetector";
import { installManager } from "../services/InstallManager";
import { deploymentManager } from "../services/DeploymentManager";
import { nexusApi } from "../services/NexusApiService";
import { downloadManager } from "../services/DownloadManager";
import { collectionService } from "../services/CollectionService";
import { collectionAutomation } from "../services/CollectionAutomation";
import {
  animationBuildService,
  AnimationBuildProgress,
} from "../services/AnimationBuildService";
import { getDatabase } from "../database";
import { getGameMapping } from "@shared/constants/games";
import type {
  AppSettings,
  AppPaths,
  NexusUser,
  DownloadRequest,
  CollectionInfo,
} from "@shared/types";
import { DEFAULT_SETTINGS } from "@shared/constants";

// Track games that have had their mod folder structures repaired this session
const repairedGames = new Set<string>();

export function registerIpcHandlers(): void {
  logger.info("Registering IPC handlers");

  // App handlers
  ipcMain.handle("app:getVersion", () => {
    return app.getVersion();
  });

  ipcMain.handle("app:openExternal", async (_event, url: string) => {
    // Validate URL - only allow HTTP/HTTPS and specific trusted domains
    try {
      const parsed = new URL(url);
      if (!["https:", "http:"].includes(parsed.protocol)) {
        throw new Error("Only HTTP/HTTPS URLs are allowed");
      }
      // Allow only trusted domains
      const trustedDomains = [
        "nexusmods.com",
        "www.nexusmods.com",
        "staticdelivery.nexusmods.com",
        "cf-files.nexusmods.com",
        "github.com",
      ];
      const hostname = parsed.hostname.toLowerCase();
      const isTrusted = trustedDomains.some(
        (domain) => hostname === domain || hostname.endsWith("." + domain),
      );
      if (!isTrusted) {
        logger.warn("Blocked attempt to open untrusted URL", { url, hostname });
        throw new Error("URL domain not in trusted list");
      }
      await shell.openExternal(url);
    } catch (error) {
      logger.error("Failed to open external URL", { url, error });
      throw error;
    }
  });

  ipcMain.handle("app:showItemInFolder", (_event, filePath: string) => {
    // Validate path - only allow paths within app data directories
    const paths = getAppPaths();
    const allowedPrefixes = [paths.downloads, paths.staging, paths.data];
    const normalizedPath = filePath.replace(/\\/g, "/");
    const isAllowed = allowedPrefixes.some((prefix) =>
      normalizedPath.startsWith(prefix.replace(/\\/g, "/")),
    );
    if (!isAllowed) {
      logger.warn("Blocked attempt to show item outside allowed directories", {
        filePath,
      });
      throw new Error("Path not in allowed directories");
    }
    shell.showItemInFolder(filePath);
  });

  // Settings handlers
  ipcMain.handle("settings:getPaths", (): AppPaths => {
    return getAppPaths();
  });

  ipcMain.handle("settings:get", (): AppSettings => {
    const db = getDatabase();
    const paths = getAppPaths();

    // Get settings from database or use defaults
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
      general: {
        downloadPath: getSettingValue("downloadPath", paths.downloads),
        stagingPath: getSettingValue("stagingPath", paths.staging),
        maxConcurrentDownloads: getSettingValue(
          "maxConcurrentDownloads",
          DEFAULT_SETTINGS.general.maxConcurrentDownloads,
        ),
        autoDeployOnInstall: getSettingValue(
          "autoDeployOnInstall",
          DEFAULT_SETTINGS.general.autoDeployOnInstall,
        ),
        checkUpdatesOnStartup: getSettingValue(
          "checkUpdatesOnStartup",
          DEFAULT_SETTINGS.general.checkUpdatesOnStartup,
        ),
      },
      nexus: {
        showNsfwContent: getSettingValue(
          "showNsfwContent",
          DEFAULT_SETTINGS.nexus.showNsfwContent,
        ),
      },
      appearance: {
        theme: getSettingValue("theme", DEFAULT_SETTINGS.appearance.theme),
      },
      proton: {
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
      },
    };
  });

  ipcMain.handle("settings:set", (_event, settings: Partial<AppSettings>) => {
    const db = getDatabase();

    const setSetting = (key: string, value: unknown): void => {
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
      ).run(key, JSON.stringify(value));
    };

    if (settings.general) {
      if (settings.general.downloadPath !== undefined) {
        setSetting("downloadPath", settings.general.downloadPath);
      }
      if (settings.general.stagingPath !== undefined) {
        setSetting("stagingPath", settings.general.stagingPath);
      }
      if (settings.general.maxConcurrentDownloads !== undefined) {
        setSetting(
          "maxConcurrentDownloads",
          settings.general.maxConcurrentDownloads,
        );
      }
      if (settings.general.autoDeployOnInstall !== undefined) {
        setSetting("autoDeployOnInstall", settings.general.autoDeployOnInstall);
      }
      if (settings.general.checkUpdatesOnStartup !== undefined) {
        setSetting(
          "checkUpdatesOnStartup",
          settings.general.checkUpdatesOnStartup,
        );
      }
    }

    if (settings.nexus) {
      if (settings.nexus.showNsfwContent !== undefined) {
        setSetting("showNsfwContent", settings.nexus.showNsfwContent);
      }
    }

    if (settings.appearance) {
      if (settings.appearance.theme !== undefined) {
        setSetting("theme", settings.appearance.theme);
      }
    }

    if (settings.proton) {
      if (settings.proton.useCopyMode !== undefined) {
        setSetting("proton.useCopyMode", settings.proton.useCopyMode);
      }
      if (settings.proton.autoInstallVcruntime !== undefined) {
        setSetting(
          "proton.autoInstallVcruntime",
          settings.proton.autoInstallVcruntime,
        );
      }
      if (settings.proton.handleCaseSensitivity !== undefined) {
        setSetting(
          "proton.handleCaseSensitivity",
          settings.proton.handleCaseSensitivity,
        );
      }
    }

    logger.info("Settings updated", { settings });
  });

  // Games handlers
  ipcMain.handle("games:detectSteam", async () => {
    try {
      logger.info("Starting game detection");
      const games = await steamDetector.detectSupportedGames();
      logger.info("Game detection complete", { count: games.length });
      return games;
    } catch (error) {
      logger.error("Failed to detect games", { error });
      throw error;
    }
  });

  ipcMain.handle("games:getAllManaged", () => {
    const db = getDatabase();
    const games = db
      .prepare("SELECT * FROM games ORDER BY name")
      .all() as any[];
    return games.map((game) => ({
      id: game.id,
      steamAppId: game.steam_app_id,
      nexusGameId: game.nexus_game_id,
      name: game.name,
      installPath: game.install_path,
      protonPrefix: game.proton_prefix,
      modPath: game.mod_path,
      executablePath: game.executable_path,
      imageUrl: game.image_url,
      addedAt: game.added_at,
      lastPlayed: game.last_played,
    }));
  });

  ipcMain.handle("games:addManaged", async (_event, gameId: string) => {
    logger.info("Adding managed game", { gameId });

    // Get the detected game info
    const detectedGames = await steamDetector.detectSupportedGames();
    const game = detectedGames.find((g) => g.id === gameId);

    if (!game) {
      throw new Error("Game not found in detected games");
    }

    const db = getDatabase();
    const now = new Date().toISOString();

    // Insert into database
    db.prepare(
      `
      INSERT OR REPLACE INTO games (id, steam_app_id, nexus_game_id, name, install_path, proton_prefix, mod_path, executable_path, added_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      game.id,
      game.steamAppId,
      game.nexusGameId,
      game.name,
      game.installPath,
      game.protonPrefix || null,
      game.modPath,
      game.executablePath || null,
      now,
    );

    // Create default profile for this game
    const profileId = `${gameId}_default`;
    db.prepare(
      `
      INSERT OR IGNORE INTO profiles (id, game_id, name, is_default, created_at)
      VALUES (?, ?, ?, ?, ?)
    `,
    ).run(profileId, gameId, "Default", 1, now);

    logger.info("Game added to managed list", {
      gameId: game.id,
      name: game.name,
    });

    return {
      id: game.id,
      steamAppId: game.steamAppId,
      nexusGameId: game.nexusGameId,
      name: game.name,
      installPath: game.installPath,
      protonPrefix: game.protonPrefix,
      modPath: game.modPath,
      executablePath: game.executablePath,
      addedAt: now,
    };
  });

  ipcMain.handle("games:removeManaged", (_event, gameId: string) => {
    const db = getDatabase();
    db.prepare("DELETE FROM games WHERE id = ?").run(gameId);
    logger.info("Removed managed game", { gameId });
  });

  // Mods handlers
  ipcMain.handle("mods:getForGame", async (_event, gameId: string) => {
    const db = getDatabase();

    // Auto-repair mod folder structures once per session for Bethesda games
    if (!repairedGames.has(gameId)) {
      repairedGames.add(gameId);

      // Check if this is a Bethesda game that might need repair
      const game = db
        .prepare("SELECT steam_app_id FROM games WHERE id = ?")
        .get(gameId) as { steam_app_id: string } | undefined;
      if (game) {
        const gameMapping = getGameMapping(game.steam_app_id);
        if (gameMapping?.pluginExtensions) {
          // This is a Bethesda game - run repair in background
          logger.info(
            "Auto-repairing mod folder structures for Bethesda game",
            { gameId },
          );
          try {
            const result =
              await installManager.repairModFolderStructures(gameId);
            if (result.repaired > 0) {
              logger.info("Auto-repair fixed mod folder structures", {
                gameId,
                repaired: result.repaired,
              });
            }
          } catch (error) {
            logger.warn("Auto-repair failed", { gameId, error });
          }
        }
      }
    }

    const mods = db
      .prepare("SELECT * FROM mods WHERE game_id = ? ORDER BY load_order")
      .all(gameId) as any[];

    return mods.map((mod) => {
      const files = db
        .prepare("SELECT * FROM mod_files WHERE mod_id = ?")
        .all(mod.id as string) as Record<string, unknown>[];

      // Load all collection associations for this mod from junction table
      const collections = db
        .prepare(
          "SELECT collection_id, collection_slug, collection_name FROM mod_collections WHERE mod_id = ?",
        )
        .all(mod.id as string) as {
        collection_id: number;
        collection_slug: string;
        collection_name: string | null;
      }[];

      return {
        id: mod.id,
        gameId: mod.game_id,
        nexusModId: mod.nexus_mod_id,
        nexusFileId: mod.nexus_file_id,
        name: mod.name,
        version: mod.version,
        author: mod.author,
        description: mod.description,
        stagingPath: mod.staging_path,
        archivePath: mod.archive_path,
        imageUrl: mod.image_url,
        categoryId: mod.category_id,
        installedAt: mod.installed_at,
        updatedAt: mod.updated_at,
        enabled: Boolean(mod.enabled),
        loadOrder: mod.load_order,
        // Collection tracking - array of all collections this mod belongs to
        collections: collections.map((c) => ({
          collectionId: c.collection_id,
          collectionSlug: c.collection_slug,
          collectionName: c.collection_name,
        })),
        // Legacy fields (first collection for backward compatibility)
        collectionId: collections[0]?.collection_id,
        collectionSlug: collections[0]?.collection_slug,
        collectionName: collections[0]?.collection_name,
        files: files.map((file) => ({
          id: file.id,
          modId: file.mod_id,
          relativePath: file.relative_path,
          size: file.size,
          hash: file.hash,
        })),
      };
    });
  });

  ipcMain.handle(
    "mods:setEnabled",
    (_event, modId: string, enabled: boolean) => {
      const db = getDatabase();
      db.prepare("UPDATE mods SET enabled = ? WHERE id = ?").run(
        enabled ? 1 : 0,
        modId,
      );
      logger.info("Mod enabled state changed", { modId, enabled });
    },
  );

  ipcMain.handle(
    "mods:setLoadOrder",
    (_event, gameId: string, modIds: string[]) => {
      const db = getDatabase();
      const stmt = db.prepare(
        "UPDATE mods SET load_order = ? WHERE id = ? AND game_id = ?",
      );

      db.transaction(() => {
        modIds.forEach((modId, index) => {
          stmt.run(index, modId, gameId);
        });
      })();

      logger.info("Load order updated", { gameId, modCount: modIds.length });
    },
  );

  ipcMain.handle("mods:selectArchive", async () => {
    const window = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(window!, {
      title: "Select Mod Archive",
      properties: ["openFile"],
      filters: [
        { name: "Archives", extensions: ["zip", "7z", "rar", "tar", "gz"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  });

  ipcMain.handle(
    "mods:installFromFile",
    async (
      _event,
      gameId: string,
      archivePath: string,
      modName?: string,
      collectionInfo?: {
        collectionId?: number;
        collectionSlug?: string;
        collectionName?: string;
      },
    ) => {
      logger.info("Installing mod from file", {
        gameId,
        archivePath,
        modName,
        collectionInfo,
      });
      try {
        const mod = await installManager.installFromFile({
          gameId,
          archivePath,
          modName,
          collectionId: collectionInfo?.collectionId,
          collectionSlug: collectionInfo?.collectionSlug,
          collectionName: collectionInfo?.collectionName,
        });
        return mod;
      } catch (error) {
        logger.error("Failed to install mod from file", { error });
        throw error;
      }
    },
  );

  ipcMain.handle("mods:install", async (_event, downloadId: string) => {
    logger.info("Installing mod from download", { downloadId });

    const db = getDatabase();
    const download = db
      .prepare("SELECT * FROM downloads WHERE id = ?")
      .get(downloadId) as any;

    if (!download) {
      throw new Error("Download not found");
    }

    if (!download.final_path) {
      throw new Error("Download not completed");
    }

    const mod = await installManager.installFromFile({
      gameId: download.game_id,
      archivePath: download.final_path,
      modName: download.mod_name,
      version: download.version || undefined,
      nexusModId: download.nexus_mod_id || undefined,
      nexusFileId: download.nexus_file_id || undefined,
      collectionId: download.collection_id || undefined,
      collectionSlug: download.collection_slug || undefined,
      collectionName: download.collection_name || undefined,
    });

    return mod;
  });

  ipcMain.handle("mods:uninstall", async (_event, modId: string) => {
    logger.info("Uninstalling mod", { modId });
    await installManager.uninstallMod(modId);
  });

  // Repair mod folder structures for a game (fixes mods installed before normalization)
  ipcMain.handle(
    "mods:repairFolderStructures",
    async (_event, gameId: string) => {
      logger.info("Repairing mod folder structures", { gameId });
      return installManager.repairModFolderStructures(gameId);
    },
  );

  // Remove a mod from a specific collection (doesn't delete files)
  ipcMain.handle(
    "mods:removeFromCollection",
    async (_event, modId: string, collectionSlug: string) => {
      logger.info("Removing mod from collection", { modId, collectionSlug });
      const db = getDatabase();

      // Remove from junction table
      db.prepare(
        "DELETE FROM mod_collections WHERE mod_id = ? AND collection_slug = ?",
      ).run(modId, collectionSlug);

      // Check if mod still belongs to any collection
      const remainingCollections = db
        .prepare(
          "SELECT COUNT(*) as count FROM mod_collections WHERE mod_id = ?",
        )
        .get(modId) as { count: number };

      // Update legacy fields on mods table if needed
      if (remainingCollections.count === 0) {
        db.prepare(
          `
        UPDATE mods SET collection_id = NULL, collection_slug = NULL, collection_name = NULL
        WHERE id = ?
      `,
        ).run(modId);
      }

      logger.info("Removed mod from collection", {
        modId,
        collectionSlug,
        remainingCollections: remainingCollections.count,
      });
      return { remainingCollections: remainingCollections.count };
    },
  );

  // FOMOD handlers
  ipcMain.handle("mods:getFomodConfig", (_event, modId: string) => {
    logger.info("Getting FOMOD config", { modId });
    return installManager.getFomodConfig(modId);
  });

  ipcMain.handle("mods:scanForFomod", async (_event, modId: string) => {
    logger.info("Scanning mod for FOMOD structure", { modId });
    return installManager.scanModForFomod(modId);
  });

  ipcMain.handle(
    "mods:applyFomodChoices",
    async (_event, modId: string, selectedChoices: string[]) => {
      logger.info("Applying FOMOD choices", { modId, selectedChoices });
      return installManager.applyFomodChoices(modId, selectedChoices);
    },
  );

  // Downloads handlers
  ipcMain.handle("downloads:getQueue", () => {
    return downloadManager.getQueue();
  });

  ipcMain.handle("downloads:getHistory", () => {
    return downloadManager.getHistory();
  });

  ipcMain.handle(
    "downloads:add",
    async (_event, request: DownloadRequest & { url: string }) => {
      logger.info("Adding download", { modName: request.modName });
      return downloadManager.addToQueue(request);
    },
  );

  ipcMain.handle("downloads:pause", (_event, downloadId: string) => {
    logger.info("Pausing download", { downloadId });
    downloadManager.pauseDownload(downloadId);
  });

  ipcMain.handle("downloads:resume", (_event, downloadId: string) => {
    logger.info("Resuming download", { downloadId });
    downloadManager.resumeDownload(downloadId);
  });

  ipcMain.handle("downloads:cancel", (_event, downloadId: string) => {
    logger.info("Cancelling download", { downloadId });
    downloadManager.cancelDownload(downloadId);
  });

  ipcMain.handle("downloads:remove", (_event, downloadId: string) => {
    logger.info("Removing download", { downloadId });
    downloadManager.cancelDownload(downloadId); // Same as cancel - removes from queue and deletes
  });

  ipcMain.handle("downloads:clearCompleted", () => {
    logger.info("Clearing completed downloads");
    downloadManager.clearCompleted();
  });

  // Profiles handlers
  ipcMain.handle("profiles:getForGame", (_event, gameId: string) => {
    const db = getDatabase();
    const profiles = db
      .prepare("SELECT * FROM profiles WHERE game_id = ? ORDER BY name")
      .all(gameId) as any[];

    return profiles.map((profile) => {
      const profileMods = db
        .prepare(
          "SELECT mod_id, enabled, load_order FROM profile_mods WHERE profile_id = ? ORDER BY load_order",
        )
        .all(profile.id as string) as {
        mod_id: string;
        enabled: number;
        load_order: number;
      }[];

      return {
        id: profile.id,
        gameId: profile.game_id,
        name: profile.name,
        isDefault: Boolean(profile.is_default),
        createdAt: profile.created_at,
        updatedAt: profile.updated_at,
        enabledMods: profileMods
          .filter((pm) => pm.enabled)
          .map((pm) => pm.mod_id),
        loadOrder: profileMods.map((pm) => pm.mod_id),
      };
    });
  });

  ipcMain.handle("profiles:getActive", (_event, gameId: string) => {
    const db = getDatabase();
    const activeProfile = db
      .prepare(
        `
        SELECT p.* FROM profiles p
        JOIN active_profiles ap ON p.id = ap.profile_id
        WHERE ap.game_id = ?
      `,
      )
      .get(gameId) as Record<string, unknown> | undefined;

    if (!activeProfile) return null;

    const profileMods = db
      .prepare(
        "SELECT mod_id, enabled, load_order FROM profile_mods WHERE profile_id = ? ORDER BY load_order",
      )
      .all(activeProfile.id as string) as {
      mod_id: string;
      enabled: number;
      load_order: number;
    }[];

    return {
      id: activeProfile.id,
      gameId: activeProfile.game_id,
      name: activeProfile.name,
      isDefault: Boolean(activeProfile.is_default),
      createdAt: activeProfile.created_at,
      updatedAt: activeProfile.updated_at,
      enabledMods: profileMods
        .filter((pm) => pm.enabled)
        .map((pm) => pm.mod_id),
      loadOrder: profileMods.map((pm) => pm.mod_id),
    };
  });

  // Deployment handlers
  ipcMain.handle("deploy:getStatus", (_event, gameId: string) => {
    const db = getDatabase();
    const deployment = db
      .prepare("SELECT * FROM deployments WHERE game_id = ?")
      .get(gameId) as Record<string, unknown> | undefined;

    if (!deployment) {
      return {
        isDeployed: false,
        fileCount: 0,
        conflicts: [],
      };
    }

    const fileCount = db
      .prepare(
        "SELECT COUNT(*) as count FROM deployed_files WHERE deployment_id = ?",
      )
      .get(deployment.id) as { count: number };

    return {
      isDeployed: true,
      deployedAt: deployment.deployed_at,
      profileId: deployment.profile_id,
      fileCount: fileCount.count,
      conflicts: [], // TODO: Implement conflict detection
    };
  });

  ipcMain.handle(
    "deploy:execute",
    async (_event, gameId: string, profileId: string) => {
      logger.info("Executing deployment", { gameId, profileId });
      try {
        // Ensure profile exists
        const db = getDatabase();
        const existingProfile = db
          .prepare("SELECT id FROM profiles WHERE id = ?")
          .get(profileId);
        if (!existingProfile) {
          const now = new Date().toISOString();
          db.prepare(
            `
          INSERT INTO profiles (id, game_id, name, is_default, created_at)
          VALUES (?, ?, ?, ?, ?)
        `,
          ).run(profileId, gameId, "Default", 1, now);
          logger.info("Created default profile", { profileId });
        }

        const result = await deploymentManager.deploy(gameId, profileId);
        return result;
      } catch (error) {
        logger.error("Deployment failed", { error });
        throw error;
      }
    },
  );

  ipcMain.handle("deploy:purge", async (_event, gameId: string) => {
    logger.info("Purging deployment", { gameId });
    try {
      await deploymentManager.purge(gameId);
    } catch (error) {
      logger.error("Purge failed", { error });
      throw error;
    }
  });

  ipcMain.handle("deploy:repair", async (_event, gameId: string) => {
    logger.info("Repairing game folder", { gameId });
    try {
      const result = await deploymentManager.repair(gameId);
      logger.info("Repair complete", result);
      return result;
    } catch (error) {
      logger.error("Repair failed", { error });
      throw error;
    }
  });

  // Auth handlers
  ipcMain.handle("auth:getUser", (): NexusUser | null => {
    return nexusApi.getCurrentUser();
  });

  ipcMain.handle("auth:isAuthenticated", (): boolean => {
    return nexusApi.isAuthenticated();
  });

  ipcMain.handle("auth:login", async (): Promise<NexusUser> => {
    logger.info("Starting Nexus OAuth login");
    try {
      const user = await nexusApi.login();
      logger.info("Nexus login successful", { username: user.username });
      return user;
    } catch (error) {
      logger.error("Nexus login failed", { error });
      throw error;
    }
  });

  ipcMain.handle("auth:logout", () => {
    logger.info("Logging out of Nexus");
    nexusApi.logout();
  });

  // Nexus API handlers
  ipcMain.handle(
    "nexus:getDownloadUrls",
    async (
      _event,
      gameId: string,
      modId: number,
      fileId: number,
      key?: string,
      expires?: number,
    ) => {
      logger.info("Getting download URLs", { gameId, modId, fileId });
      try {
        const urls = await nexusApi.getDownloadUrls(
          gameId,
          modId,
          fileId,
          key,
          expires,
        );
        return urls;
      } catch (error) {
        logger.error("Failed to get download URLs", { error });
        throw error;
      }
    },
  );

  ipcMain.handle(
    "nexus:getModInfo",
    async (_event, gameId: string, modId: number) => {
      logger.info("Getting mod info", { gameId, modId });
      return nexusApi.getModInfo(gameId, modId);
    },
  );

  ipcMain.handle(
    "nexus:getFileInfo",
    async (_event, gameId: string, modId: number, fileId: number) => {
      logger.info("Getting file info", { gameId, modId, fileId });
      return nexusApi.getFileInfo(gameId, modId, fileId);
    },
  );

  ipcMain.handle(
    "nexus:getModFiles",
    async (_event, gameId: string, modId: number) => {
      logger.info("Getting mod files", { gameId, modId });
      return nexusApi.getModFiles(gameId, modId);
    },
  );

  ipcMain.handle(
    "nexus:checkModUpdate",
    async (_event, gameId: string, modId: number, currentVersion: string) => {
      logger.info("Checking mod update", { gameId, modId, currentVersion });
      try {
        const modInfo = await nexusApi.getModInfo(gameId, modId);
        const files = await nexusApi.getModFiles(gameId, modId);

        // Find main files (category 1 = Main, 4 = Main Files)
        const mainFiles =
          files.files?.filter(
            (f) => f.category_id === 1 || f.category_id === 4,
          ) || [];
        // Sort by upload timestamp descending to get newest first
        mainFiles.sort((a, b) => b.uploaded_timestamp - a.uploaded_timestamp);

        const latestFile = mainFiles[0];

        // Normalize version strings for comparison
        // Handles cases like "1.0" vs "1.0.0", "7.3" vs "7.3.0", etc.
        const normalizeVersion = (v: string): string => {
          if (!v) return "";
          // Remove common prefixes/suffixes and normalize
          return v
            .toLowerCase()
            .replace(/^v/, "") // Remove leading 'v'
            .replace(/[-_]/g, ".") // Replace dashes/underscores with dots
            .replace(/\.0+$/, "") // Remove trailing .0
            .replace(/\.0+\./g, ".") // Remove extra zeros in middle
            .trim();
        };

        const normalizedCurrent = normalizeVersion(currentVersion);
        const normalizedLatest = normalizeVersion(latestFile?.version || "");

        // Only flag as update if versions are truly different after normalization
        // and the current version doesn't match either the file version or mod version
        const hasUpdate =
          latestFile &&
          normalizedCurrent !== normalizedLatest &&
          normalizedCurrent !== normalizeVersion(modInfo.version) &&
          normalizedCurrent !== "1.0"; // Ignore default '1.0' versions as they're likely placeholder

        return {
          hasUpdate,
          currentVersion,
          latestVersion: latestFile?.version || modInfo.version,
          latestFile: latestFile
            ? {
                fileId: latestFile.file_id,
                name: latestFile.name,
                version: latestFile.version,
                fileName: latestFile.file_name,
                size: latestFile.size_kb,
                uploadedAt: latestFile.uploaded_timestamp,
              }
            : null,
          modName: modInfo.name,
        };
      } catch (error) {
        logger.error("Failed to check mod update", { error, gameId, modId });
        throw error;
      }
    },
  );

  // Download with Nexus API
  ipcMain.handle(
    "downloads:startNxm",
    async (_event, request: DownloadRequest) => {
      logger.info("Starting NXM download", {
        nexusGameId: request.gameId,
        modId: request.nexusModId,
      });
      try {
        // Look up internal game ID from Nexus game ID
        const db = getDatabase();
        const game = db
          .prepare("SELECT id, name FROM games WHERE nexus_game_id = ?")
          .get(request.gameId) as { id: string; name: string } | undefined;

        if (!game) {
          // Game not managed - provide helpful error
          throw new Error(
            `Game "${request.gameId}" is not added to the manager. Please add the game first from the Games page.`,
          );
        }

        logger.info("Resolved game ID", {
          nexusGameId: request.gameId,
          internalGameId: game.id,
          gameName: game.name,
        });

        // Fetch mod and file info to get version and author
        let version = request.version;
        let author: string | undefined;

        try {
          // Get mod info for author
          const modInfo = await nexusApi.getModInfo(
            request.gameId,
            request.nexusModId,
          );
          author = modInfo.author;

          // Get file info for version if not provided
          if (!version) {
            const fileInfo = await nexusApi.getFileInfo(
              request.gameId,
              request.nexusModId,
              request.nexusFileId,
            );
            version = fileInfo.version;
          }
          logger.info("Fetched mod info from Nexus API", { version, author });
        } catch (err) {
          logger.warn("Failed to fetch mod info, will use defaults", {
            error: err,
          });
        }

        // Get download URLs from Nexus API
        const urls = await nexusApi.getDownloadUrls(
          request.gameId, // Use Nexus game ID for API call
          request.nexusModId,
          request.nexusFileId,
          request.key,
          request.expires,
        );

        if (!urls || urls.length === 0) {
          throw new Error(
            "No download URLs available. Premium membership may be required.",
          );
        }

        // Use the first available URL
        const downloadUrl = urls[0].URI;
        logger.info("Got download URL", {
          url: downloadUrl.substring(0, 50) + "...",
        });

        // Add to download queue with internal game ID, version, and author
        const downloadId = await downloadManager.addToQueue({
          ...request,
          gameId: game.id, // Use internal game ID for database
          url: downloadUrl,
          version,
          author,
        });

        return downloadId;
      } catch (error) {
        logger.error("Failed to start NXM download", { error });
        throw error;
      }
    },
  );

  // Collection handlers
  ipcMain.handle(
    "collections:getInfo",
    async (
      _event,
      slug: string,
      revisionNumber?: number,
    ): Promise<CollectionInfo> => {
      logger.info("Getting collection info", { slug, revisionNumber });
      try {
        const info = await collectionService.getCollectionInfo(
          slug,
          revisionNumber,
        );
        logger.info("Got collection info", {
          name: info.name,
          modCount: info.totalMods,
          totalSize: info.totalSize,
        });
        return info;
      } catch (error) {
        logger.error("Failed to get collection info", { error });
        throw error;
      }
    },
  );

  ipcMain.handle(
    "collections:installMod",
    async (
      _event,
      nexusGameId: string,
      modId: number,
      fileId: number,
      modName: string,
      fileName: string,
      fileSize: number,
      downloadUri?: string,
      collectionInfo?: {
        collectionId?: number;
        collectionSlug?: string;
        collectionName?: string;
      },
    ) => {
      logger.info("Installing collection mod", {
        nexusGameId,
        modId,
        fileId,
        modName,
        downloadUri,
        collectionSlug: collectionInfo?.collectionSlug,
      });
      try {
        // Look up internal game ID from Nexus game ID
        const db = getDatabase();
        const game = db
          .prepare("SELECT id, name FROM games WHERE nexus_game_id = ?")
          .get(nexusGameId) as { id: string; name: string } | undefined;

        if (!game) {
          throw new Error(
            `Game "${nexusGameId}" is not added to the manager. Please add the game first from the Games page.`,
          );
        }

        // Check if mod is already installed - skip if so
        const existingMod = db
          .prepare(
            "SELECT id, name FROM mods WHERE game_id = ? AND nexus_mod_id = ?",
          )
          .get(game.id, modId) as { id: string; name: string } | undefined;

        if (existingMod) {
          logger.info("Skipping already installed mod", {
            modName,
            modId,
            existingModId: existingMod.id,
          });

          // Add to junction table so mod shows up in this collection's tab
          // Uses INSERT OR IGNORE so duplicate entries are silently skipped
          if (collectionInfo?.collectionSlug && collectionInfo?.collectionId) {
            db.prepare(
              `
            INSERT OR IGNORE INTO mod_collections (mod_id, collection_id, collection_slug, collection_name)
            VALUES (?, ?, ?, ?)
          `,
            ).run(
              existingMod.id,
              collectionInfo.collectionId,
              collectionInfo.collectionSlug,
              collectionInfo.collectionName || null,
            );
            logger.info("Added existing mod to collection", {
              modId: existingMod.id,
              collectionSlug: collectionInfo.collectionSlug,
            });
          }

          return {
            skipped: true,
            reason: "already_installed",
            existingModName: existingMod.name,
          };
        }

        let downloadUrl: string;

        // Try to use downloadUri first if it looks like a valid URL
        if (
          downloadUri &&
          (downloadUri.startsWith("http://") ||
            downloadUri.startsWith("https://"))
        ) {
          logger.info("Using direct download URI from collection", {
            modName,
            uri: downloadUri.substring(0, 50) + "...",
          });
          downloadUrl = downloadUri;
        } else {
          // Fall back to Nexus API (requires premium for direct downloads)
          const urls = await nexusApi.getDownloadUrls(
            nexusGameId,
            modId,
            fileId,
          );

          if (!urls || urls.length === 0) {
            throw new Error(
              "No download URLs available. Premium membership may be required for this mod.",
            );
          }

          downloadUrl = urls[0].URI;
          logger.info("Got download URL from API for collection mod", {
            modName,
            url: downloadUrl.substring(0, 50) + "...",
          });
        }

        // Fetch mod and file info to get version and author
        let version: string | undefined;
        let author: string | undefined;

        try {
          // Get mod info for author
          const modInfo = await nexusApi.getModInfo(nexusGameId, modId);
          author = modInfo.author;

          // Get file info for version
          const fileInfo = await nexusApi.getFileInfo(
            nexusGameId,
            modId,
            fileId,
          );
          version = fileInfo.version;

          logger.info("Fetched mod info from Nexus API for collection mod", {
            version,
            author,
          });
        } catch (err) {
          logger.warn(
            "Failed to fetch mod info for collection mod, will use defaults",
            { error: err },
          );
        }

        // Add to download queue
        const downloadId = await downloadManager.addToQueue({
          gameId: game.id,
          nexusModId: modId,
          nexusFileId: fileId,
          modName,
          fileName,
          fileSize,
          url: downloadUrl,
          version,
          author,
          collectionId: collectionInfo?.collectionId,
          collectionSlug: collectionInfo?.collectionSlug,
          collectionName: collectionInfo?.collectionName,
        });

        return downloadId;
      } catch (error) {
        logger.error("Failed to install collection mod", {
          error,
          modName,
          modId,
        });
        throw error;
      }
    },
  );

  // Open mod download page in browser (for non-premium users)
  ipcMain.handle(
    "collections:openModPage",
    async (_event, nexusGameId: string, modId: number, fileId: number) => {
      // Construct the mod files page URL with the specific file highlighted
      const url = `https://www.nexusmods.com/${nexusGameId}/mods/${modId}?tab=files&file_id=${fileId}&nmm=1`;
      logger.info("Opening mod download page", { url });
      await shell.openExternal(url);
    },
  );

  // Check if user has premium membership
  ipcMain.handle("collections:checkPremium", async () => {
    const user = nexusApi.getCurrentUser();
    return user?.isPremium || false;
  });

  // Start automated collection download (uses browser automation)
  ipcMain.handle(
    "collections:startAutomation",
    async (_event, gameId: string, collectionSlug: string) => {
      logger.info("Starting collection automation", { gameId, collectionSlug });

      const windows = BrowserWindow.getAllWindows();

      collectionAutomation.startCollectionDownload(
        gameId,
        collectionSlug,
        // onProgress
        (current, total, modName) => {
          windows.forEach((window) => {
            window.webContents.send("collection:automationProgress", {
              current,
              total,
              modName,
            });
          });
        },
        // onComplete
        () => {
          windows.forEach((window) => {
            window.webContents.send("collection:automationComplete");
          });
        },
        // onError
        (error) => {
          windows.forEach((window) => {
            window.webContents.send("collection:automationError", { error });
          });
        },
      );
    },
  );

  // Stop collection automation
  ipcMain.handle("collections:stopAutomation", () => {
    logger.info("Stopping collection automation");
    collectionAutomation.stop();
  });

  // Check if automation is running
  ipcMain.handle("collections:isAutomationRunning", () => {
    return collectionAutomation.isAutomationRunning();
  });

  // Plugin management handlers
  ipcMain.handle("plugins:getForGame", (_event, gameId: string) => {
    logger.info("Getting plugins for game", { gameId });
    return deploymentManager.getPluginsForGame(gameId);
  });

  ipcMain.handle(
    "plugins:setEnabled",
    (_event, gameId: string, filename: string, enabled: boolean) => {
      logger.info("Setting plugin enabled", { gameId, filename, enabled });
      deploymentManager.setPluginEnabled(gameId, filename, enabled);
    },
  );

  ipcMain.handle(
    "plugins:setEnabledBatch",
    (
      _event,
      gameId: string,
      plugins: Array<{ filename: string; enabled: boolean }>,
    ) => {
      logger.info("Setting plugins enabled (batch)", {
        gameId,
        count: plugins.length,
      });
      deploymentManager.setPluginsEnabled(gameId, plugins);
    },
  );

  ipcMain.handle(
    "plugins:setLoadOrder",
    (_event, gameId: string, filenames: string[]) => {
      logger.info("Setting plugin load order", {
        gameId,
        count: filenames.length,
      });
      deploymentManager.setPluginLoadOrder(gameId, filenames);
    },
  );

  ipcMain.handle("plugins:syncToFile", async (_event, gameId: string) => {
    logger.info("Syncing plugins to file", { gameId });
    await deploymentManager.syncPluginsToFile(gameId);
  });

  ipcMain.handle("plugins:scanAndSync", async (_event, gameId: string) => {
    logger.info("Scanning and syncing plugins", { gameId });
    return deploymentManager.scanAndSyncPlugins(gameId);
  });

  // Animation build handlers
  ipcMain.handle("animations:detectEngines", async (_event, gameId: string) => {
    logger.info("Detecting animation engines", { gameId });
    return animationBuildService.detectEngines(gameId);
  });

  ipcMain.handle(
    "animations:buildAnimations",
    async (_event, gameId: string, engineName?: "pandora" | "nemesis") => {
      logger.info("Building animations", { gameId, engineName });

      const windows = BrowserWindow.getAllWindows();

      // Set up progress listener
      const progressHandler = (progress: AnimationBuildProgress) => {
        windows.forEach((window) => {
          window.webContents.send("animations:progress", progress);
        });
      };

      animationBuildService.on("progress", progressHandler);

      try {
        const result = await animationBuildService.buildAnimations(
          gameId,
          engineName,
        );
        return result;
      } finally {
        animationBuildService.off("progress", progressHandler);
      }
    },
  );

  ipcMain.handle("animations:cancelBuild", () => {
    logger.info("Cancelling animation build");
    return animationBuildService.cancelBuild();
  });

  ipcMain.handle("animations:isBuilding", () => {
    return animationBuildService.isBuilding();
  });

  ipcMain.handle("animations:requiresBuild", async (_event, gameId: string) => {
    return animationBuildService.requiresBuild(gameId);
  });

  logger.info("IPC handlers registered");
}
