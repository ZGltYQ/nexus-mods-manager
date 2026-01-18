export * from './games';

export const APP_NAME = 'Nexus Mods Manager';
export const APP_ID = 'nexus-mods-manager';

// Nexus Mods OAuth configuration
export const NEXUS_OAUTH_CONFIG = {
  clientId: 'vortex', // Using Vortex client ID for compatibility
  authorizationEndpoint: 'https://users.nexusmods.com/oauth/authorize',
  tokenEndpoint: 'https://users.nexusmods.com/oauth/token',
  userInfoEndpoint: 'https://users.nexusmods.com/oauth/userinfo',
  scope: 'openid profile email',
  // Redirect port will be dynamically assigned
  redirectHost: '127.0.0.1',
};

// API endpoints
export const NEXUS_API = {
  baseUrl: 'https://api.nexusmods.com',
  gamesListUrl: 'https://data.nexusmods.com/file/nexus-data/games.json',
};

// Default settings
export const DEFAULT_SETTINGS = {
  general: {
    maxConcurrentDownloads: 3,
    autoDeployOnInstall: false,
    checkUpdatesOnStartup: true,
  },
  nexus: {
    showNsfwContent: false,
  },
  appearance: {
    theme: 'system' as const,
  },
  proton: {
    // Use file copies instead of symlinks - required for Proton/Wine compatibility
    useCopyMode: true,
    // Automatically install vcruntime140.dll when SKSE mods are detected
    autoInstallVcruntime: true,
    // Deploy textures/meshes to both case variants (Textures/ and textures/)
    handleCaseSensitivity: true,
  },
};

// Download constants
export const DOWNLOAD_CHUNK_SIZE = 1024 * 1024; // 1MB chunks for progress reporting
export const MAX_CONCURRENT_DOWNLOADS = 5;
export const DOWNLOAD_RETRY_ATTEMPTS = 3;
export const DOWNLOAD_RETRY_DELAY = 5000; // 5 seconds

// Deployment constants
export const DEPLOYMENT_MARKER = '.__managed_by_nmm';
