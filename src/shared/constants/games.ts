import type { GameMapping } from "../types/game";

// Known game mappings from Steam AppID to Nexus Mods domain
// This list can be expanded as more games are supported
export const GAME_MAPPINGS: GameMapping[] = [
  // Bethesda Games
  {
    steamAppId: "489830",
    nexusGameId: "skyrimspecialedition",
    name: "The Elder Scrolls V: Skyrim Special Edition",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "Skyrim Special Edition",
    pluginExtensions: [".esp", ".esm", ".esl"],
  },
  {
    steamAppId: "72850",
    nexusGameId: "skyrim",
    name: "The Elder Scrolls V: Skyrim",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "Skyrim",
    pluginExtensions: [".esp", ".esm"],
  },
  {
    steamAppId: "377160",
    nexusGameId: "fallout4",
    name: "Fallout 4",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "Fallout4",
    pluginExtensions: [".esp", ".esm", ".esl"],
  },
  {
    steamAppId: "22380",
    nexusGameId: "falloutnewvegas",
    name: "Fallout: New Vegas",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "FalloutNV",
    pluginExtensions: [".esp", ".esm"],
  },
  {
    steamAppId: "22370",
    nexusGameId: "fallout3",
    name: "Fallout 3",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "Fallout3",
    pluginExtensions: [".esp", ".esm"],
  },
  {
    steamAppId: "1151340",
    nexusGameId: "starfield",
    name: "Starfield",
    modPaths: [
      {
        type: "data",
        path: "Data",
        isProtonPath: false,
      },
    ],
    pluginPath: "Starfield",
    pluginExtensions: [".esp", ".esm", ".esl"],
  },

  // CD Projekt RED Games
  {
    steamAppId: "292030",
    nexusGameId: "witcher3",
    name: "The Witcher 3: Wild Hunt",
    modPaths: [
      {
        type: "mods",
        path: "Mods",
        isProtonPath: false,
      },
    ],
  },
  {
    steamAppId: "1091500",
    nexusGameId: "cyberpunk2077",
    name: "Cyberpunk 2077",
    modPaths: [
      {
        type: "archive",
        path: "archive/pc/mod",
        isProtonPath: false,
      },
    ],
  },

  // Stardew Valley
  {
    steamAppId: "413150",
    nexusGameId: "stardewvalley",
    name: "Stardew Valley",
    modPaths: [
      {
        type: "mods",
        path: "Mods",
        isProtonPath: false,
      },
    ],
  },

  // Monster Hunter
  {
    steamAppId: "582010",
    nexusGameId: "monsterhunterworld",
    name: "Monster Hunter: World",
    modPaths: [
      {
        type: "nativepc",
        path: "nativePC",
        isProtonPath: false,
      },
    ],
  },

  // Baldur's Gate 3
  {
    steamAppId: "1086940",
    nexusGameId: "baldursgate3",
    name: "Baldur's Gate 3",
    modPaths: [
      {
        type: "mods",
        path: "users/steamuser/AppData/Local/Larian Studios/Baldur's Gate 3/Mods",
        isProtonPath: true,
      },
    ],
  },

  // Elden Ring
  {
    steamAppId: "1245620",
    nexusGameId: "eldenring",
    name: "Elden Ring",
    modPaths: [
      {
        type: "mods",
        path: "Game/mods",
        isProtonPath: false,
      },
    ],
  },

  // Mount & Blade II: Bannerlord
  {
    steamAppId: "261550",
    nexusGameId: "mountandblade2bannerlord",
    name: "Mount & Blade II: Bannerlord",
    modPaths: [
      {
        type: "modules",
        path: "Modules",
        isProtonPath: false,
      },
    ],
  },

  // Dark Souls III
  {
    steamAppId: "374320",
    nexusGameId: "darksouls3",
    name: "Dark Souls III",
    modPaths: [
      {
        type: "mods",
        path: "Game/mods",
        isProtonPath: false,
      },
    ],
  },

  // Sekiro
  {
    steamAppId: "814380",
    nexusGameId: "sekiro",
    name: "Sekiro: Shadows Die Twice",
    modPaths: [
      {
        type: "mods",
        path: "mods",
        isProtonPath: false,
      },
    ],
  },

  // Resident Evil Games
  {
    steamAppId: "883710",
    nexusGameId: "residentevil2",
    name: "Resident Evil 2",
    modPaths: [
      {
        type: "natives",
        path: "natives",
        isProtonPath: false,
      },
    ],
  },
  {
    steamAppId: "952060",
    nexusGameId: "residentevil3",
    name: "Resident Evil 3",
    modPaths: [
      {
        type: "natives",
        path: "natives",
        isProtonPath: false,
      },
    ],
  },
  {
    steamAppId: "1196590",
    nexusGameId: "residentevilvillage",
    name: "Resident Evil Village",
    modPaths: [
      {
        type: "natives",
        path: "natives",
        isProtonPath: false,
      },
    ],
  },

  // Hogwarts Legacy
  {
    steamAppId: "990080",
    nexusGameId: "hogwartslegacy",
    name: "Hogwarts Legacy",
    modPaths: [
      {
        type: "paks",
        path: "Phoenix/Content/Paks/~mods",
        isProtonPath: false,
      },
    ],
  },

  // Marvel Rivals
  {
    steamAppId: "2767030",
    nexusGameId: "marvelrivals",
    name: "Marvel Rivals",
    modPaths: [
      {
        type: "paks",
        path: "MarvelGame/Marvel/Content/Paks/~mods",
        isProtonPath: false,
      },
    ],
  },
];

// Helper to find game by Steam AppID
export function getGameMapping(steamAppId: string): GameMapping | undefined {
  // Normalize the ID to handle cases like "489830.0" vs "489830"
  const normalizedId = String(steamAppId).replace(/\.0$/, "");
  return GAME_MAPPINGS.find((m) => m.steamAppId === normalizedId);
}

// Helper to find game by Nexus domain
export function getGameMappingByNexusId(
  nexusGameId: string,
): GameMapping | undefined {
  return GAME_MAPPINGS.find((m) => m.nexusGameId === nexusGameId);
}
