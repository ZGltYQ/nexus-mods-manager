# Nexus Mods Manager

A Linux-native Electron application for managing mods from Nexus Mods, focused on Steam/Proton games.

## Features

- **Steam/Proton Game Detection** - Automatically detects installed Steam games and their Proton prefixes
- **Nexus Mods Integration** - OAuth authentication, mod downloading, and NXM protocol handler
- **Symlink Deployment** - Fast, space-efficient mod deployment using symbolic links
- **Profile Management** - Create multiple mod configurations per game
- **Download Manager** - Queue-based downloads with pause/resume support

## Requirements

- Linux (tested on Fedora, Ubuntu, Arch)
- Node.js 18+
- Steam (for game detection)

## Development

### Install dependencies

```bash
npm install
```

### Run in development mode

```bash
npm run dev
```

### Build for production

```bash
npm run build
```

### Package for distribution

```bash
# Build AppImage
npm run package:appimage

# Build .deb package
npm run package:deb

# Build all Linux packages
npm run package
```

## Project Structure

```
src/
├── main/                   # Electron main process
│   ├── services/           # Core services (Steam, Downloads, etc.)
│   ├── database/           # SQLite database setup
│   ├── ipc/                # IPC handlers
│   └── utils/              # Utility functions
├── preload/                # Preload scripts (context bridge)
├── renderer/               # React frontend
│   └── src/
│       ├── components/     # React components
│       ├── pages/          # Page components
│       ├── store/          # Redux store
│       └── styles/         # CSS styles
└── shared/                 # Shared types and constants
```

## Supported Games

The following games are currently supported:

- The Elder Scrolls V: Skyrim Special Edition
- Fallout 4
- Fallout: New Vegas
- Fallout 3
- Starfield
- The Witcher 3: Wild Hunt
- Cyberpunk 2077
- Stardew Valley
- Monster Hunter: World
- Baldur's Gate 3
- Elden Ring
- Mount & Blade II: Bannerlord
- Dark Souls III
- Sekiro: Shadows Die Twice
- Resident Evil 2, 3, Village
- Hogwarts Legacy

More games can be added by editing `src/shared/constants/games.ts`.

## Data Storage

Following the XDG Base Directory Specification:

- **Data**: `~/.local/share/nexus-mods-manager/` (database, staging, downloads)
- **Config**: `~/.config/nexus-mods-manager/` (settings)
- **Cache**: `~/.cache/nexus-mods-manager/` (logs, temporary files)

## License

MIT
