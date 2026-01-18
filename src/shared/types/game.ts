export interface DetectedGame {
  id: string;
  name: string;
  steamAppId: string;
  installPath: string;
  protonPrefix: string | null;
  nexusGameId: string;
  modPath: string;
  executablePath: string;
  imageUrl?: string;
}

export interface ManagedGame extends DetectedGame {
  addedAt: number;
  lastPlayed?: number;
}

export interface NexusGameInfo {
  id: number;
  name: string;
  forumUrl: string;
  nexusmodsUrl: string;
  genre: string;
  domain_name: string;
  approvedDate: number;
  fileCount: number;
  downloads: number;
  mods: number;
}

export interface SteamGame {
  appId: string;
  name: string;
  installDir: string;
  library: string;
  sizeOnDisk?: number;
  lastUpdated?: number;
}

export interface SteamLibrary {
  path: string;
  label?: string;
  totalSize?: number;
  apps: Record<string, string>;
}

// Known game mappings from Steam AppID to Nexus domain
export interface GameMapping {
  steamAppId: string;
  nexusGameId: string;
  name: string;
  modPaths: ModPathConfig[];
  // Plugin management for Bethesda games
  pluginPath?: string; // Relative path inside Proton prefix AppData/Local
  pluginExtensions?: string[]; // e.g., ['.esp', '.esm', '.esl']
}

export interface ModPathConfig {
  type: string;
  path: string;
  isProtonPath?: boolean;
}
