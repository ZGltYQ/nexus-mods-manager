import fs from 'fs/promises';
import path from 'path';
import { parse as parseVdf } from 'vdf-parser';
import { getSteamPaths, getProtonPrefixPath } from '../utils/paths';
import { logger } from '../utils/logger';
import type { SteamGame, SteamLibrary, DetectedGame } from '@shared/types';
import { GAME_MAPPINGS } from '@shared/constants/games';

export class SteamDetector {
  private steamPath: string | null = null;
  private libraryFoldersCache: SteamLibrary[] | null = null;

  async detectSteamPath(): Promise<string | null> {
    if (this.steamPath) return this.steamPath;

    const possiblePaths = getSteamPaths();

    for (const steamPath of possiblePaths) {
      try {
        const stat = await fs.stat(steamPath);
        if (stat.isDirectory()) {
          // Verify it's a valid Steam installation
          const configPath = path.join(steamPath, 'config');
          const configStat = await fs.stat(configPath);
          if (configStat.isDirectory()) {
            this.steamPath = steamPath;
            logger.info('Found Steam installation', { path: steamPath });
            return steamPath;
          }
        }
      } catch {
        // Path doesn't exist, continue
      }
    }

    logger.warn('Steam installation not found');
    return null;
  }

  async getLibraryFolders(): Promise<SteamLibrary[]> {
    // Return cached result if available
    if (this.libraryFoldersCache) {
      return this.libraryFoldersCache;
    }

    const steamPath = await this.detectSteamPath();
    if (!steamPath) return [];

    const libraries: SteamLibrary[] = [];

    // Try different VDF locations
    const vdfPaths = [
      path.join(steamPath, 'config/libraryfolders.vdf'),
      path.join(steamPath, 'steamapps/libraryfolders.vdf'),
    ];

    for (const vdfPath of vdfPaths) {
      try {
        const content = await fs.readFile(vdfPath, 'utf8');
        const parsed = parseVdf(content) as Record<string, unknown>;

        const libraryFolders = parsed.libraryfolders || parsed.LibraryFolders;
        if (!libraryFolders || typeof libraryFolders !== 'object') continue;

        // Parse library entries
        for (const [key, value] of Object.entries(libraryFolders as Record<string, unknown>)) {
          if (key === 'contentstatsid') continue;

          const entry = value as Record<string, unknown>;
          const libraryPath = entry.path as string;

          if (libraryPath) {
            const apps = entry.apps as Record<string, string> || {};
            libraries.push({
              path: libraryPath,
              label: entry.label as string | undefined,
              totalSize: entry.totalsize ? parseInt(entry.totalsize as string, 10) : undefined,
              apps,
            });
          }
        }

        if (libraries.length > 0) {
          logger.info('Found Steam libraries', { count: libraries.length });
          this.libraryFoldersCache = libraries;
          return libraries;
        }
      } catch (err) {
        logger.debug(`Failed to parse VDF at ${vdfPath}`, { error: err });
      }
    }

    // Fallback: add the main Steam path as a library
    libraries.push({
      path: steamPath,
      apps: {},
    });

    this.libraryFoldersCache = libraries;
    return libraries;
  }

  async getInstalledGames(): Promise<SteamGame[]> {
    const libraries = await this.getLibraryFolders();
    const games: SteamGame[] = [];

    for (const library of libraries) {
      const steamappsPath = path.join(library.path, 'steamapps');

      try {
        const files = await fs.readdir(steamappsPath);
        const manifestFiles = files.filter((f) => f.startsWith('appmanifest_') && f.endsWith('.acf'));

        for (const manifestFile of manifestFiles) {
          try {
            const manifestPath = path.join(steamappsPath, manifestFile);
            const content = await fs.readFile(manifestPath, 'utf8');
            const parsed = parseVdf(content) as Record<string, unknown>;

            const appState = parsed.AppState as Record<string, unknown>;
            if (!appState) continue;

            const appId = appState.appid != null ? String(appState.appid) : '';
            const name = appState.name != null ? String(appState.name) : '';
            const installDir = appState.installdir != null ? String(appState.installdir) : '';

            if (appId && name && installDir) {
              const installPath = path.join(steamappsPath, 'common', installDir);

              // Verify the game directory exists
              try {
                await fs.access(installPath);
                games.push({
                  appId,
                  name,
                  installDir,
                  library: library.path,
                  sizeOnDisk: appState.SizeOnDisk
                    ? parseInt(appState.SizeOnDisk as string, 10)
                    : undefined,
                  lastUpdated: appState.LastUpdated
                    ? parseInt(appState.LastUpdated as string, 10)
                    : undefined,
                });
              } catch {
                // Game directory doesn't exist, skip
              }
            }
          } catch (err) {
            logger.debug(`Failed to parse manifest ${manifestFile}`, { error: err });
          }
        }
      } catch (err) {
        logger.debug(`Failed to read steamapps in ${library.path}`, { error: err });
      }
    }

    logger.info('Detected Steam games', { count: games.length });
    return games;
  }

  async getProtonPrefix(appId: string | number): Promise<string | null> {
    const libraries = await this.getLibraryFolders();
    const appIdStr = String(appId);

    for (const library of libraries) {
      // getProtonPrefixPath expects the library path, not steamapps path
      const prefixPath = getProtonPrefixPath(library.path, appIdStr);

      try {
        const stat = await fs.stat(prefixPath);
        if (stat.isDirectory()) {
          logger.debug('Found Proton prefix', { appId, path: prefixPath });
          return prefixPath;
        }
      } catch {
        // Prefix doesn't exist in this library
      }
    }

    return null;
  }

  async detectSupportedGames(): Promise<DetectedGame[]> {
    const steamGames = await this.getInstalledGames();
    const detectedGames: DetectedGame[] = [];

    // Filter out non-game entries (runtimes, tools, etc.)
    const nonGamePrefixes = ['Steam Linux Runtime', 'Proton', 'Steamworks'];
    const actualGames = steamGames.filter(
      (g) => !nonGamePrefixes.some((prefix) => g.name.startsWith(prefix))
    );

    for (const steamGame of actualGames) {
      const mapping = GAME_MAPPINGS.find((m) => m.steamAppId === String(steamGame.appId));

      const installPath = path.join(
        steamGame.library,
        'steamapps/common',
        steamGame.installDir
      );

      // Check for Proton prefix
      const protonPrefix = await this.getProtonPrefix(steamGame.appId);

      // Determine mod path based on game configuration or default
      let modPath: string;
      let nexusGameId = '';

      if (mapping) {
        nexusGameId = mapping.nexusGameId;
        const modPathConfig = mapping.modPaths[0];

        if (protonPrefix && modPathConfig.isProtonPath) {
          modPath = path.join(protonPrefix, 'drive_c', modPathConfig.path);
        } else {
          modPath = path.join(installPath, modPathConfig.path);
        }
      } else {
        // Default mod path for unmapped games
        modPath = path.join(installPath, 'Mods');
      }

      detectedGames.push({
        id: `steam_${steamGame.appId}`,
        name: steamGame.name,
        steamAppId: String(steamGame.appId),
        installPath,
        protonPrefix,
        nexusGameId,
        modPath,
        executablePath: '',
      });
    }

    logger.info('Detected games', { count: detectedGames.length });
    return detectedGames;
  }
}

export const steamDetector = new SteamDetector();
