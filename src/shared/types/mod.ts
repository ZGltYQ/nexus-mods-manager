// Collection association for a mod
export interface ModCollectionAssociation {
  collectionId: number;
  collectionSlug: string;
  collectionName?: string;
}

export interface InstalledMod {
  id: string;
  gameId: string;
  nexusModId: number;
  nexusFileId: number;
  name: string;
  version: string;
  author: string;
  description?: string;
  stagingPath: string;
  archivePath?: string;
  files: ModFile[];
  installedAt: number;
  updatedAt?: number;
  enabled: boolean;
  loadOrder: number;
  imageUrl?: string;
  categoryId?: number;
  // Collection tracking - a mod can belong to multiple collections
  collections: ModCollectionAssociation[];
  // Legacy single-collection fields (deprecated, use collections array)
  collectionId?: number;
  collectionSlug?: string;
  collectionName?: string;
  // FOMOD pending indicator - true if FOMOD options need to be configured
  fomodPending?: boolean;
}

export interface ModFile {
  id: string;
  modId: string;
  relativePath: string;
  size: number;
  hash?: string;
}

export interface DeployedMod {
  modId: string;
  deployedAt: number;
  files: DeployedFile[];
}

export interface DeployedFile {
  sourcePath: string;
  targetPath: string;
  modId: string;
}

export interface ModConflict {
  filePath: string;
  mods: Array<{
    modId: string;
    modName: string;
    loadOrder: number;
  }>;
  winner: string;
}

export interface NexusModInfo {
  mod_id: number;
  game_id: number;
  domain_name: string;
  name: string;
  summary: string;
  description: string;
  version: string;
  author: string;
  uploaded_by: string;
  uploaded_users_profile_url: string;
  picture_url: string;
  created_timestamp: number;
  updated_timestamp: number;
  contains_adult_content: boolean;
  status: string;
  available: boolean;
  category_id: number;
  endorsement_count: number;
}

export interface NexusModFile {
  id: number[];
  uid: number;
  file_id: number;
  name: string;
  version: string;
  category_id: number;
  category_name: string;
  is_primary: boolean;
  size: number;
  file_name: string;
  uploaded_timestamp: number;
  mod_version: string;
  external_virus_scan_url: string;
  description: string;
  size_kb: number;
  changelog_html: string;
}

export interface NexusDownloadUrl {
  name: string;
  short_name: string;
  URI: string;
}

export interface NexusModFilesResponse {
  files: NexusModFile[];
  file_updates: Array<{
    old_file_id: number;
    new_file_id: number;
    old_file_name: string;
    new_file_name: string;
    uploaded_timestamp: number;
    uploaded_time: string;
  }>;
}

export interface ModUpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  latestFile: {
    fileId: number;
    name: string;
    version: string;
    fileName: string;
    size: number;
    uploadedAt: number;
  } | null;
  modName: string;
}

export interface ModStructure {
  type: 'simple' | 'data_folder' | 'fomod' | 'unknown';
  dataPath?: string;
  files: string[];
  hasPlugins: boolean;
  pluginFiles: string[];
}

// Diff-based deployment types
export interface DeploymentManifestEntry {
  relPath: string;        // Relative path from game mod folder
  sourcePath: string;     // Absolute path to staging file
  targetPath: string;     // Absolute path to game file
  modId: string;          // Which mod owns this file
  modName: string;        // Mod name for logging
  mtime: number;          // Source file modification time
}

export interface DeploymentDiff {
  added: DeploymentManifestEntry[];
  removed: DeploymentManifestEntry[];
  sourceChanged: DeploymentManifestEntry[];  // Different mod now owns file
  contentChanged: DeploymentManifestEntry[]; // Same mod but file updated
  unchanged: number;
}

// Collection installation options
export interface CollectionInstallOptions {
  collectionId?: number;
  collectionSlug?: string;
  collectionName?: string;
}

// FOMOD Configuration Types
export interface FomodChoice {
  name: string;           // Folder name (e.g., "01 Curvy")
  displayName?: string;   // Parsed display name (e.g., "Curvy")
  description?: string;   // Description from ModuleConfig.xml
  selected: boolean;      // Whether this choice is selected
  required: boolean;      // Whether this is a required choice (must be included)
  category?: string;      // Category/group this choice belongs to
  hasContent: boolean;    // Whether the folder contains actual mod content
}

export interface FomodConfig {
  hasFomod: boolean;              // Whether this mod has a FOMOD structure
  fomodType: 'numbered' | 'variant' | 'xml' | 'none';  // Type of FOMOD structure
  choices: FomodChoice[];         // Available choices
  applied: boolean;               // Whether choices have been applied/merged
  xmlParsed: boolean;             // Whether ModuleConfig.xml was successfully parsed
  originalFolders?: string[];     // Original folder names before any processing
}

export interface FomodApplyOptions {
  modId: string;
  selectedChoices: string[];      // Folder names to apply
}

// Plugin types for ESP/ESM/ESL management
export interface Plugin {
  id: number;
  gameId: string;
  filename: string;
  modId: string | null;           // Which mod installed this plugin (null for base game)
  modName?: string;               // Mod name for display
  enabled: boolean;
  loadOrder: number;
  isMaster: boolean;              // ESM files are masters
}

export interface PluginInfo {
  filename: string;
  modId: string | null;
  modName?: string;
  enabled: boolean;
  loadOrder: number;
  isMaster: boolean;
  extension: string;              // .esp, .esm, .esl
}

export interface PluginLoadOrderChange {
  filename: string;
  newOrder: number;
}
