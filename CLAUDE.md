# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build Commands

```bash
npm install          # Install dependencies
npm run dev          # Run in development mode (hot reload)
npm run build        # Build for production
npm run lint         # Run ESLint
npm run typecheck    # Run TypeScript type checking
npm run test         # Run tests with Vitest
npm run package      # Build all Linux packages (AppImage, deb)
```

## Architecture

This is an Electron application with a React frontend for managing Nexus Mods on Linux.

### Process Architecture

- **Main Process** (`src/main/`): Node.js backend handling file system, database, downloads, and native integrations
- **Preload** (`src/preload/`): Context bridge exposing IPC API to renderer via `window.electron`
- **Renderer** (`src/renderer/`): React/Redux frontend
- **Shared** (`src/shared/`): TypeScript types and constants used by both processes

### Main Process Services (`src/main/services/`)

| Service | Purpose |
|---------|---------|
| `SteamDetector` | Parses Steam library folders and VDF files to detect installed games |
| `DownloadManager` | Queue-based download system with pause/resume, respects `maxConcurrentDownloads` setting |
| `InstallManager` | Extracts mod archives to staging directory, validates for path traversal |
| `DeploymentManager` | Creates symlinks from staging to game mod folders |
| `NexusOAuthService` | PKCE OAuth flow with Nexus Mods, manages tokens |
| `NexusApiService` | Wrapper for Nexus Mods API calls |
| `CollectionAutomation` | Puppeteer-based automation for downloading collections (non-premium users) |
| `NxmProtocolHandler` | Parses `nxm://` protocol URLs |

### Data Flow

1. **Mod Installation**: Archive → `InstallManager` extracts to staging → Database entry created
2. **Deployment**: `DeploymentManager` reads enabled mods → Creates symlinks in game's mod folder
3. **Downloads**: NXM link → `NxmProtocolHandler` parses → `DownloadManager` queues → Auto-install on complete

### Database

Tables: `games`, `mods`, `mod_files`, `deployed_files`, `downloads`, `profiles`, `settings`, `migrations`

### Redux Store (`src/renderer/src/store/`)

Slices: `games`, `mods`, `downloads`, `profiles`, `settings`, `auth`, `ui`, `toast`

All IPC calls go through `window.electron.*` API defined in preload.

### IPC Pattern

All event listeners in preload return unsubscribe functions for cleanup:
```typescript
const unsub = window.electron.downloads.onProgress(callback);
// In useEffect cleanup:
return () => unsub();
```

## Key Files

- `src/shared/constants/games.ts` - Game mappings (Steam AppID → Nexus domain, mod paths)
- `src/main/database/index.ts` - Schema migrations
- `src/main/ipc/handlers.ts` - All IPC handler registrations
- `src/renderer/src/App.tsx` - Main app with NXM protocol handling
- `src/renderer/src/styles/globals.css` - Theme variables (dark/light mode)

## Adding New Games

Edit `src/shared/constants/games.ts` and add a `GameMapping` entry with:
- `steamAppId`: Steam application ID
- `nexusGameId`: Nexus Mods domain name
- `name`: Display name
- `modPaths`: Array of mod installation paths (relative to game directory)
