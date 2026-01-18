import type { DetectedGame, ManagedGame, NexusGameInfo } from "./game";
import type {
  InstalledMod,
  ModConflict,
  NexusModInfo,
  NexusModFile,
  NexusDownloadUrl,
} from "./mod";
import type {
  Profile,
  CreateProfileRequest,
  UpdateProfileRequest,
} from "./profile";
import type { Download, DownloadProgress, DownloadRequest } from "./download";
import type { AuthState, LoginResult } from "./auth";

// Settings types
export interface AppSettings {
  general: {
    downloadPath: string;
    stagingPath: string;
    maxConcurrentDownloads: number;
    autoDeployOnInstall: boolean;
    checkUpdatesOnStartup: boolean;
  };
  nexus: {
    showNsfwContent: boolean;
  };
  appearance: {
    theme: "light" | "dark" | "system";
  };
  proton: {
    // Use file copies instead of symlinks (required for Proton/Wine compatibility)
    useCopyMode: boolean;
    // Automatically install vcruntime140.dll when SKSE mods are detected
    autoInstallVcruntime: boolean;
    // Deploy textures/meshes to both case variants (Textures/ and textures/)
    handleCaseSensitivity: boolean;
  };
}

// Deployment types
export interface DeploymentStatus {
  isDeployed: boolean;
  deployedAt?: number;
  profileId?: string;
  fileCount: number;
  conflicts: ModConflict[];
}

export interface DeploymentResult {
  success: boolean;
  deployedFiles: number;
  conflicts: ModConflict[];
  errors?: string[];
  // Diff-based deployment stats
  stats?: {
    added: number;
    removed: number;
    sourceChanged: number;
    contentChanged: number;
    unchanged: number;
  };
}

// IPC Channel definitions
export interface IpcChannels {
  // Auth
  "auth:login": { invoke: []; result: LoginResult };
  "auth:logout": { invoke: []; result: void };
  "auth:getStatus": { invoke: []; result: AuthState };
  "auth:refreshToken": { invoke: []; result: LoginResult };

  // Games
  "games:detectSteam": { invoke: []; result: DetectedGame[] };
  "games:addManaged": { invoke: [gameId: string]; result: ManagedGame };
  "games:removeManaged": { invoke: [gameId: string]; result: void };
  "games:getAllManaged": { invoke: []; result: ManagedGame[] };
  "games:getNexusGames": { invoke: []; result: NexusGameInfo[] };
  "games:setActive": { invoke: [gameId: string]; result: void };

  // Mods
  "mods:getForGame": { invoke: [gameId: string]; result: InstalledMod[] };
  "mods:install": { invoke: [downloadId: string]; result: InstalledMod };
  "mods:uninstall": { invoke: [modId: string]; result: void };
  "mods:setEnabled": {
    invoke: [modId: string, enabled: boolean];
    result: void;
  };
  "mods:setLoadOrder": {
    invoke: [gameId: string, modIds: string[]];
    result: void;
  };
  "mods:getConflicts": { invoke: [gameId: string]; result: ModConflict[] };

  // Downloads
  "downloads:add": { invoke: [request: DownloadRequest]; result: string };
  "downloads:pause": { invoke: [downloadId: string]; result: void };
  "downloads:resume": { invoke: [downloadId: string]; result: void };
  "downloads:cancel": { invoke: [downloadId: string]; result: void };
  "downloads:remove": { invoke: [downloadId: string]; result: void };
  "downloads:getQueue": { invoke: []; result: Download[] };
  "downloads:getHistory": { invoke: []; result: Download[] };

  // Deployment
  "deploy:execute": {
    invoke: [gameId: string, profileId: string];
    result: DeploymentResult;
  };
  "deploy:purge": { invoke: [gameId: string]; result: void };
  "deploy:getStatus": { invoke: [gameId: string]; result: DeploymentStatus };

  // Profiles
  "profiles:getForGame": { invoke: [gameId: string]; result: Profile[] };
  "profiles:create": {
    invoke: [request: CreateProfileRequest];
    result: Profile;
  };
  "profiles:update": {
    invoke: [request: UpdateProfileRequest];
    result: Profile;
  };
  "profiles:delete": { invoke: [profileId: string]; result: void };
  "profiles:setActive": {
    invoke: [gameId: string, profileId: string];
    result: void;
  };
  "profiles:getActive": { invoke: [gameId: string]; result: Profile | null };

  // Nexus API
  "nexus:searchMods": {
    invoke: [gameId: string, query: string];
    result: NexusModInfo[];
  };
  "nexus:getModInfo": {
    invoke: [gameId: string, modId: number];
    result: NexusModInfo;
  };
  "nexus:getModFiles": {
    invoke: [gameId: string, modId: number];
    result: NexusModFile[];
  };
  "nexus:getDownloadUrls": {
    invoke: [
      gameId: string,
      modId: number,
      fileId: number,
      key?: string,
      expires?: number,
    ];
    result: NexusDownloadUrl[];
  };

  // Settings
  "settings:get": { invoke: []; result: AppSettings };
  "settings:set": { invoke: [settings: Partial<AppSettings>]; result: void };
  "settings:getPaths": { invoke: []; result: AppPaths };

  // App
  "app:getVersion": { invoke: []; result: string };
  "app:openExternal": { invoke: [url: string]; result: void };
  "app:showItemInFolder": { invoke: [path: string]; result: void };
}

// Event channels (main -> renderer)
export interface IpcEvents {
  "download:progress": DownloadProgress;
  "download:complete": { downloadId: string; path: string };
  "download:error": { downloadId: string; error: string };
  "download:started": { downloadId: string };
  "deployment:progress": { current: number; total: number; file: string };
  "deployment:complete": DeploymentResult;
  "auth:statusChanged": AuthState;
  "nxm:received": { gameId: string; modId: number; fileId: number };
}

// App paths
export interface AppPaths {
  data: string;
  config: string;
  cache: string;
  database: string;
  staging: string;
  downloads: string;
  logs: string;
}
