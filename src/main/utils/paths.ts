import path from 'path';
import os from 'os';
import fs from 'fs/promises';
import type { AppPaths } from '@shared/types';

const APP_NAME = 'nexus-mods-manager';

export function getAppPaths(): AppPaths {
  const home = os.homedir();

  // XDG Base Directory specification
  const xdgDataHome = process.env.XDG_DATA_HOME || path.join(home, '.local/share');
  const xdgConfigHome = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  const xdgCacheHome = process.env.XDG_CACHE_HOME || path.join(home, '.cache');

  const dataDir = path.join(xdgDataHome, APP_NAME);
  const configDir = path.join(xdgConfigHome, APP_NAME);
  const cacheDir = path.join(xdgCacheHome, APP_NAME);

  return {
    data: dataDir,
    config: configDir,
    cache: cacheDir,
    database: path.join(dataDir, 'database.sqlite'),
    staging: path.join(dataDir, 'staging'),
    downloads: path.join(dataDir, 'downloads'),
    logs: path.join(cacheDir, 'logs'),
  };
}

export async function ensureAppDirectories(): Promise<void> {
  const paths = getAppPaths();

  const directories = [
    paths.data,
    paths.config,
    paths.cache,
    paths.staging,
    paths.downloads,
    paths.logs,
  ];

  for (const dir of directories) {
    await fs.mkdir(dir, { recursive: true });
  }
}

export function getSteamPaths(): string[] {
  const home = os.homedir();

  return [
    path.join(home, '.steam/steam'),
    path.join(home, '.local/share/Steam'),
    '/usr/share/steam',
    path.join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam'), // Flatpak
    path.join(home, 'snap/steam/common/.local/share/Steam'), // Snap
  ];
}

export function getProtonPrefixPath(steamPath: string, appId: string): string {
  return path.join(steamPath, 'steamapps/compatdata', appId, 'pfx');
}

export function getProtonDriveCPath(prefixPath: string): string {
  return path.join(prefixPath, 'drive_c');
}

export function normalizePathSeparators(inputPath: string): string {
  // Linux uses forward slashes, but we might encounter Windows paths in Proton
  return inputPath.replace(/\\/g, '/');
}

export function joinProtonPath(prefixPath: string, ...segments: string[]): string {
  const driveCPath = getProtonDriveCPath(prefixPath);
  const normalizedSegments = segments.map(normalizePathSeparators);
  return path.join(driveCPath, ...normalizedSegments);
}
