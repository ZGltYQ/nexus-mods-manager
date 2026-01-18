import { contextBridge, ipcRenderer } from "electron";
import type {
  AppSettings,
  AppPaths,
  DetectedGame,
  ManagedGame,
  InstalledMod,
  Profile,
  Download,
  DownloadProgress,
  DownloadRequest,
  DeploymentStatus,
  DeploymentResult,
  CreateProfileRequest,
  UpdateProfileRequest,
  NxmLink,
  NexusUser,
  CollectionInfo,
  FomodConfig,
} from "@shared/types";
import type { PluginInfo } from "@shared/types/mod";

// Re-export types for preload
export interface NexusDownloadUrl {
  name: string;
  short_name: string;
  URI: string;
}

export interface NexusModInfo {
  mod_id: number;
  game_id: number;
  name: string;
  summary: string;
  description: string;
  version: string;
  author: string;
  picture_url: string;
}

export interface NexusModFile {
  file_id: number;
  name: string;
  version: string;
  file_name: string;
  size: number;
  size_kb: number;
  size_in_bytes: number;
  category_id: number;
  uploaded_timestamp: number;
}

export interface NexusModFilesResponse {
  files: NexusModFile[];
  file_updates: Array<{
    old_file_id: number;
    new_file_id: number;
    old_file_name: string;
    new_file_name: string;
    uploaded_timestamp: number;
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

// Electron API exposed to renderer
const electronAPI = {
  // App
  app: {
    getVersion: (): Promise<string> => ipcRenderer.invoke("app:getVersion"),
    openExternal: (url: string): Promise<void> =>
      ipcRenderer.invoke("app:openExternal", url),
    showItemInFolder: (path: string): Promise<void> =>
      ipcRenderer.invoke("app:showItemInFolder", path),
  },

  // Settings
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke("settings:get"),
    set: (settings: Partial<AppSettings>): Promise<void> =>
      ipcRenderer.invoke("settings:set", settings),
    getPaths: (): Promise<AppPaths> => ipcRenderer.invoke("settings:getPaths"),
  },

  // Games
  games: {
    detectSteam: (): Promise<DetectedGame[]> =>
      ipcRenderer.invoke("games:detectSteam"),
    getAllManaged: (): Promise<ManagedGame[]> =>
      ipcRenderer.invoke("games:getAllManaged"),
    addManaged: (gameId: string): Promise<ManagedGame> =>
      ipcRenderer.invoke("games:addManaged", gameId),
    removeManaged: (gameId: string): Promise<void> =>
      ipcRenderer.invoke("games:removeManaged", gameId),
  },

  // Mods
  mods: {
    getForGame: (gameId: string): Promise<InstalledMod[]> =>
      ipcRenderer.invoke("mods:getForGame", gameId),
    install: (downloadId: string): Promise<InstalledMod> =>
      ipcRenderer.invoke("mods:install", downloadId),
    uninstall: (modId: string): Promise<void> =>
      ipcRenderer.invoke("mods:uninstall", modId),
    setEnabled: (modId: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("mods:setEnabled", modId, enabled),
    setLoadOrder: (gameId: string, modIds: string[]): Promise<void> =>
      ipcRenderer.invoke("mods:setLoadOrder", gameId, modIds),
    selectArchive: (): Promise<string | null> =>
      ipcRenderer.invoke("mods:selectArchive"),
    installFromFile: (
      gameId: string,
      archivePath: string,
      modName?: string,
      collectionInfo?: {
        collectionId?: number;
        collectionSlug?: string;
        collectionName?: string;
      },
    ): Promise<InstalledMod> =>
      ipcRenderer.invoke(
        "mods:installFromFile",
        gameId,
        archivePath,
        modName,
        collectionInfo,
      ),
    onInstalled: (
      callback: (data: { downloadId: string; mod: InstalledMod }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { downloadId: string; mod: InstalledMod },
      ) => callback(data);
      ipcRenderer.on("mod:installed", handler);
      return () => ipcRenderer.removeListener("mod:installed", handler);
    },
    removeFromCollection: (
      modId: string,
      collectionSlug: string,
    ): Promise<{ remainingCollections: number }> =>
      ipcRenderer.invoke("mods:removeFromCollection", modId, collectionSlug),
    repairFolderStructures: (
      gameId: string,
    ): Promise<{ repaired: number; errors: string[] }> =>
      ipcRenderer.invoke("mods:repairFolderStructures", gameId),
    // FOMOD handlers
    getFomodConfig: (modId: string): Promise<FomodConfig | null> =>
      ipcRenderer.invoke("mods:getFomodConfig", modId),
    scanForFomod: (modId: string): Promise<FomodConfig | null> =>
      ipcRenderer.invoke("mods:scanForFomod", modId),
    applyFomodChoices: (
      modId: string,
      selectedChoices: string[],
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke("mods:applyFomodChoices", modId, selectedChoices),
    onFomodDetected: (
      callback: (data: {
        modId: string;
        modName: string;
        fomodConfig: FomodConfig;
        gameId: string;
      }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: {
          modId: string;
          modName: string;
          fomodConfig: FomodConfig;
          gameId: string;
        },
      ) => callback(data);
      ipcRenderer.on("fomod:detected", handler);
      return () => ipcRenderer.removeListener("fomod:detected", handler);
    },
  },

  // Downloads
  downloads: {
    add: (request: DownloadRequest): Promise<string> =>
      ipcRenderer.invoke("downloads:add", request),
    pause: (downloadId: string): Promise<void> =>
      ipcRenderer.invoke("downloads:pause", downloadId),
    resume: (downloadId: string): Promise<void> =>
      ipcRenderer.invoke("downloads:resume", downloadId),
    cancel: (downloadId: string): Promise<void> =>
      ipcRenderer.invoke("downloads:cancel", downloadId),
    remove: (downloadId: string): Promise<void> =>
      ipcRenderer.invoke("downloads:remove", downloadId),
    getQueue: (): Promise<Download[]> =>
      ipcRenderer.invoke("downloads:getQueue"),
    getHistory: (): Promise<Download[]> =>
      ipcRenderer.invoke("downloads:getHistory"),
    clearCompleted: (): Promise<void> =>
      ipcRenderer.invoke("downloads:clearCompleted"),
    onProgress: (
      callback: (progress: DownloadProgress) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        progress: DownloadProgress,
      ) => callback(progress);
      ipcRenderer.on("download:progress", handler);
      return () => ipcRenderer.removeListener("download:progress", handler);
    },
    onComplete: (
      callback: (data: { downloadId: string; path: string }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { downloadId: string; path: string },
      ) => callback(data);
      ipcRenderer.on("download:complete", handler);
      return () => ipcRenderer.removeListener("download:complete", handler);
    },
    onError: (
      callback: (data: { downloadId: string; error: string }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { downloadId: string; error: string },
      ) => callback(data);
      ipcRenderer.on("download:error", handler);
      return () => ipcRenderer.removeListener("download:error", handler);
    },
    onInstallFailed: (
      callback: (data: {
        downloadId: string;
        modName: string;
        error: string;
      }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { downloadId: string; modName: string; error: string },
      ) => callback(data);
      ipcRenderer.on("mod:installFailed", handler);
      return () => ipcRenderer.removeListener("mod:installFailed", handler);
    },
  },

  // Deployment
  deploy: {
    execute: (gameId: string, profileId: string): Promise<DeploymentResult> =>
      ipcRenderer.invoke("deploy:execute", gameId, profileId),
    purge: (gameId: string): Promise<void> =>
      ipcRenderer.invoke("deploy:purge", gameId),
    repair: (
      gameId: string,
    ): Promise<{ brokenLinksRemoved: number; backupsRestored: number }> =>
      ipcRenderer.invoke("deploy:repair", gameId),
    getStatus: (gameId: string): Promise<DeploymentStatus> =>
      ipcRenderer.invoke("deploy:getStatus", gameId),
    onProgress: (
      callback: (data: {
        current: number;
        total: number;
        file: string;
      }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { current: number; total: number; file: string },
      ) => callback(data);
      ipcRenderer.on("deployment:progress", handler);
      return () => ipcRenderer.removeListener("deployment:progress", handler);
    },
    onComplete: (
      callback: (result: DeploymentResult) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        result: DeploymentResult,
      ) => callback(result);
      ipcRenderer.on("deployment:complete", handler);
      return () => ipcRenderer.removeListener("deployment:complete", handler);
    },
  },

  // Profiles
  profiles: {
    getForGame: (gameId: string): Promise<Profile[]> =>
      ipcRenderer.invoke("profiles:getForGame", gameId),
    create: (request: CreateProfileRequest): Promise<Profile> =>
      ipcRenderer.invoke("profiles:create", request),
    update: (request: UpdateProfileRequest): Promise<Profile> =>
      ipcRenderer.invoke("profiles:update", request),
    delete: (profileId: string): Promise<void> =>
      ipcRenderer.invoke("profiles:delete", profileId),
    setActive: (gameId: string, profileId: string): Promise<void> =>
      ipcRenderer.invoke("profiles:setActive", gameId, profileId),
    getActive: (gameId: string): Promise<Profile | null> =>
      ipcRenderer.invoke("profiles:getActive", gameId),
  },

  // NXM Protocol
  nxm: {
    onReceived: (
      callback: (
        link: NxmLink,
        collectionInfo?: { id: number; slug: string; name: string },
      ) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        link: NxmLink,
        collectionInfo?: { id: number; slug: string; name: string },
      ) => callback(link, collectionInfo);
      ipcRenderer.on("nxm:received", handler);
      return () => ipcRenderer.removeListener("nxm:received", handler);
    },
  },

  // Auth
  auth: {
    getUser: (): Promise<NexusUser | null> =>
      ipcRenderer.invoke("auth:getUser"),
    isAuthenticated: (): Promise<boolean> =>
      ipcRenderer.invoke("auth:isAuthenticated"),
    login: (): Promise<NexusUser> => ipcRenderer.invoke("auth:login"),
    logout: (): Promise<void> => ipcRenderer.invoke("auth:logout"),
  },

  // Nexus API
  nexus: {
    getDownloadUrls: (
      gameId: string,
      modId: number,
      fileId: number,
      key?: string,
      expires?: number,
    ): Promise<NexusDownloadUrl[]> =>
      ipcRenderer.invoke(
        "nexus:getDownloadUrls",
        gameId,
        modId,
        fileId,
        key,
        expires,
      ),
    getModInfo: (gameId: string, modId: number): Promise<NexusModInfo> =>
      ipcRenderer.invoke("nexus:getModInfo", gameId, modId),
    getFileInfo: (
      gameId: string,
      modId: number,
      fileId: number,
    ): Promise<NexusModFile> =>
      ipcRenderer.invoke("nexus:getFileInfo", gameId, modId, fileId),
    getModFiles: (
      gameId: string,
      modId: number,
    ): Promise<NexusModFilesResponse> =>
      ipcRenderer.invoke("nexus:getModFiles", gameId, modId),
    checkModUpdate: (
      gameId: string,
      modId: number,
      currentVersion: string,
    ): Promise<ModUpdateInfo> =>
      ipcRenderer.invoke("nexus:checkModUpdate", gameId, modId, currentVersion),
    startNxmDownload: (request: DownloadRequest): Promise<string> =>
      ipcRenderer.invoke("downloads:startNxm", request),
  },

  // Collections API
  collections: {
    getInfo: (slug: string, revisionNumber?: number): Promise<CollectionInfo> =>
      ipcRenderer.invoke("collections:getInfo", slug, revisionNumber),
    installMod: (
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
    ): Promise<
      string | { skipped: boolean; reason: string; existingModName: string }
    > =>
      ipcRenderer.invoke(
        "collections:installMod",
        nexusGameId,
        modId,
        fileId,
        modName,
        fileName,
        fileSize,
        downloadUri,
        collectionInfo,
      ),
    checkPremium: (): Promise<boolean> =>
      ipcRenderer.invoke("collections:checkPremium"),
    startAutomation: (gameId: string, collectionSlug: string): Promise<void> =>
      ipcRenderer.invoke("collections:startAutomation", gameId, collectionSlug),
    stopAutomation: (): Promise<void> =>
      ipcRenderer.invoke("collections:stopAutomation"),
    isAutomationRunning: (): Promise<boolean> =>
      ipcRenderer.invoke("collections:isAutomationRunning"),
    onAutomationProgress: (
      callback: (data: {
        current: number;
        total: number;
        modName: string;
      }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { current: number; total: number; modName: string },
      ) => callback(data);
      ipcRenderer.on("collection:automationProgress", handler);
      return () =>
        ipcRenderer.removeListener("collection:automationProgress", handler);
    },
    onAutomationComplete: (callback: () => void): (() => void) => {
      const handler = () => callback();
      ipcRenderer.on("collection:automationComplete", handler);
      return () =>
        ipcRenderer.removeListener("collection:automationComplete", handler);
    },
    onAutomationError: (
      callback: (data: { error: string }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: { error: string },
      ) => callback(data);
      ipcRenderer.on("collection:automationError", handler);
      return () =>
        ipcRenderer.removeListener("collection:automationError", handler);
    },
  },

  // Plugins API (ESP/ESM/ESL management)
  plugins: {
    getForGame: (gameId: string): Promise<PluginInfo[]> =>
      ipcRenderer.invoke("plugins:getForGame", gameId),
    setEnabled: (
      gameId: string,
      filename: string,
      enabled: boolean,
    ): Promise<void> =>
      ipcRenderer.invoke("plugins:setEnabled", gameId, filename, enabled),
    setEnabledBatch: (
      gameId: string,
      plugins: Array<{ filename: string; enabled: boolean }>,
    ): Promise<void> =>
      ipcRenderer.invoke("plugins:setEnabledBatch", gameId, plugins),
    setLoadOrder: (gameId: string, filenames: string[]): Promise<void> =>
      ipcRenderer.invoke("plugins:setLoadOrder", gameId, filenames),
    syncToFile: (gameId: string): Promise<void> =>
      ipcRenderer.invoke("plugins:syncToFile", gameId),
    scanAndSync: (
      gameId: string,
    ): Promise<{ added: number; removed: number }> =>
      ipcRenderer.invoke("plugins:scanAndSync", gameId),
  },

  // Animations API (Pandora/Nemesis integration)
  animations: {
    detectEngines: (
      gameId: string,
    ): Promise<
      Array<{
        name: "pandora" | "nemesis";
        displayName: string;
        executablePath: string;
        version?: string;
      }>
    > => ipcRenderer.invoke("animations:detectEngines", gameId),
    buildAnimations: (
      gameId: string,
      engineName?: "pandora" | "nemesis",
    ): Promise<{
      success: boolean;
      engine: string;
      message: string;
      logPath?: string;
      duration?: number;
    }> => ipcRenderer.invoke("animations:buildAnimations", gameId, engineName),
    cancelBuild: (): Promise<boolean> =>
      ipcRenderer.invoke("animations:cancelBuild"),
    isBuilding: (): Promise<boolean> =>
      ipcRenderer.invoke("animations:isBuilding"),
    requiresBuild: (gameId: string): Promise<boolean> =>
      ipcRenderer.invoke("animations:requiresBuild", gameId),
    onProgress: (
      callback: (progress: {
        stage: "detecting" | "starting" | "building" | "complete" | "error";
        message: string;
        percent?: number;
        engine?: string;
      }) => void,
    ): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        progress: {
          stage: "detecting" | "starting" | "building" | "complete" | "error";
          message: string;
          percent?: number;
          engine?: string;
        },
      ) => callback(progress);
      ipcRenderer.on("animations:progress", handler);
      return () => ipcRenderer.removeListener("animations:progress", handler);
    },
  },
};

// Expose API to renderer
contextBridge.exposeInMainWorld("electron", electronAPI);

// Type declaration for renderer
export type ElectronAPI = typeof electronAPI;
