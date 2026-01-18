import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { InstalledMod, ModConflict, ModUpdateInfo } from "@shared/types";

interface GameMods {
  installed: InstalledMod[];
  conflicts: ModConflict[];
}

export interface ModsState {
  byGame: Record<string, GameMods>;
  loading: boolean;
  deploying: boolean;
  error: string | null;
  // Track available updates by mod ID
  modUpdates: Record<string, ModUpdateInfo>;
  checkingUpdates: Record<string, boolean>;
}

const initialState: ModsState = {
  byGame: {},
  loading: false,
  deploying: false,
  error: null,
  modUpdates: {},
  checkingUpdates: {},
};

export const loadModsForGame = createAsyncThunk(
  "mods/loadForGame",
  async (gameId: string) => {
    const mods = await window.electron.mods.getForGame(gameId);
    return { gameId, mods };
  },
);

export const toggleModEnabled = createAsyncThunk(
  "mods/toggleEnabled",
  async ({ modId, enabled }: { modId: string; enabled: boolean }) => {
    await window.electron.mods.setEnabled(modId, enabled);
    return { modId, enabled };
  },
);

export const updateLoadOrder = createAsyncThunk(
  "mods/updateLoadOrder",
  async ({ gameId, modIds }: { gameId: string; modIds: string[] }) => {
    await window.electron.mods.setLoadOrder(gameId, modIds);
    return { gameId, modIds };
  },
);

export const uninstallMod = createAsyncThunk(
  "mods/uninstall",
  async ({ gameId, modId }: { gameId: string; modId: string }) => {
    await window.electron.mods.uninstall(modId);
    return { gameId, modId };
  },
);

export const installFromFile = createAsyncThunk(
  "mods/installFromFile",
  async ({ gameId }: { gameId: string }) => {
    // Open file dialog
    const archivePath = await window.electron.mods.selectArchive();
    if (!archivePath) {
      return null; // User cancelled
    }

    // Install the mod
    const mod = await window.electron.mods.installFromFile(gameId, archivePath);
    return { gameId, mod };
  },
);

export const deployMods = createAsyncThunk(
  "mods/deploy",
  async ({ gameId, profileId }: { gameId: string; profileId: string }) => {
    const result = await window.electron.deploy.execute(gameId, profileId);
    return { gameId, result };
  },
);

export const purgeMods = createAsyncThunk(
  "mods/purge",
  async ({ gameId }: { gameId: string }) => {
    await window.electron.deploy.purge(gameId);
    return { gameId };
  },
);

export const disableAllMods = createAsyncThunk(
  "mods/disableAll",
  async ({ gameId, modIds }: { gameId: string; modIds: string[] }) => {
    // Disable each mod
    for (const modId of modIds) {
      await window.electron.mods.setEnabled(modId, false);
    }
    return { gameId, modIds };
  },
);

export const enableAllMods = createAsyncThunk(
  "mods/enableAll",
  async ({ gameId, modIds }: { gameId: string; modIds: string[] }) => {
    // Enable each mod
    for (const modId of modIds) {
      await window.electron.mods.setEnabled(modId, true);
    }
    return { gameId, modIds };
  },
);

export const uninstallAllMods = createAsyncThunk(
  "mods/uninstallAll",
  async ({ gameId, modIds }: { gameId: string; modIds: string[] }) => {
    // Uninstall each mod
    for (const modId of modIds) {
      await window.electron.mods.uninstall(modId);
    }
    return { gameId, modIds };
  },
);

export const removeFromCollection = createAsyncThunk(
  "mods/removeFromCollection",
  async ({
    gameId,
    modId,
    collectionSlug,
  }: {
    gameId: string;
    modId: string;
    collectionSlug: string;
  }) => {
    const result = await window.electron.mods.removeFromCollection(
      modId,
      collectionSlug,
    );
    return {
      gameId,
      modId,
      collectionSlug,
      remainingCollections: result.remainingCollections,
    };
  },
);

export const checkModUpdate = createAsyncThunk(
  "mods/checkUpdate",
  async ({
    modId,
    nexusGameId,
    nexusModId,
    currentVersion,
  }: {
    modId: string;
    nexusGameId: string;
    nexusModId: number;
    currentVersion: string;
  }) => {
    const updateInfo = await window.electron.nexus.checkModUpdate(
      nexusGameId,
      nexusModId,
      currentVersion,
    );
    return { modId, updateInfo };
  },
);

export const checkAllModUpdates = createAsyncThunk(
  "mods/checkAllUpdates",
  async ({
    gameId,
    nexusGameId,
    mods,
  }: {
    gameId: string;
    nexusGameId: string;
    mods: Array<{ modId: string; nexusModId: number; version: string }>;
  }) => {
    const results: Array<{ modId: string; updateInfo: ModUpdateInfo }> = [];

    // Check updates sequentially to avoid rate limiting
    for (const mod of mods) {
      if (mod.nexusModId) {
        try {
          const updateInfo = await window.electron.nexus.checkModUpdate(
            nexusGameId,
            mod.nexusModId,
            mod.version,
          );
          results.push({ modId: mod.modId, updateInfo });
        } catch (error) {
          console.error(`Failed to check update for mod ${mod.modId}:`, error);
        }
      }
    }

    return { gameId, results };
  },
);

const modsSlice = createSlice({
  name: "mods",
  initialState,
  reducers: {
    setDeploying: (state, action: PayloadAction<boolean>) => {
      state.deploying = action.payload;
    },
    clearError: (state) => {
      state.error = null;
    },
    modInstalled: (state, action: PayloadAction<{ mod: InstalledMod }>) => {
      const { mod } = action.payload;
      const gameId = mod.gameId;
      if (!state.byGame[gameId]) {
        state.byGame[gameId] = { installed: [], conflicts: [] };
      }

      // Check if this is an update (same ID or same nexusModId)
      const existingIndex = state.byGame[gameId].installed.findIndex(
        (m) =>
          m.id === mod.id ||
          (mod.nexusModId && m.nexusModId === mod.nexusModId),
      );

      if (existingIndex !== -1) {
        // Replace existing mod (update case)
        state.byGame[gameId].installed[existingIndex] = mod;
        // Clear update notification for this mod
        delete state.modUpdates[mod.id];
        // Also clear by nexusModId in case the ID changed
        for (const modId of Object.keys(state.modUpdates)) {
          if (
            state.byGame[gameId].installed.some(
              (m) => m.id === modId && m.nexusModId === mod.nexusModId,
            )
          ) {
            delete state.modUpdates[modId];
          }
        }
      } else {
        // Add new mod
        state.byGame[gameId].installed.push(mod);
      }
    },
    clearModUpdate: (state, action: PayloadAction<string>) => {
      delete state.modUpdates[action.payload];
    },
    clearAllModUpdates: (state) => {
      state.modUpdates = {};
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadModsForGame.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loadModsForGame.fulfilled, (state, action) => {
        state.loading = false;
        state.byGame[action.payload.gameId] = {
          installed: action.payload.mods,
          conflicts: [],
        };
      })
      .addCase(loadModsForGame.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to load mods";
      })
      .addCase(toggleModEnabled.fulfilled, (state, action) => {
        const { modId, enabled } = action.payload;
        for (const gameId of Object.keys(state.byGame)) {
          const mod = state.byGame[gameId].installed.find(
            (m) => m.id === modId,
          );
          if (mod) {
            mod.enabled = enabled;
            break;
          }
        }
      })
      .addCase(updateLoadOrder.fulfilled, (state, action) => {
        const { gameId, modIds } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId].installed.forEach((mod) => {
            const newOrder = modIds.indexOf(mod.id);
            if (newOrder !== -1) {
              mod.loadOrder = newOrder;
            }
          });
          state.byGame[gameId].installed.sort(
            (a, b) => a.loadOrder - b.loadOrder,
          );
        }
      })
      .addCase(uninstallMod.fulfilled, (state, action) => {
        const { gameId, modId } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId].installed = state.byGame[
            gameId
          ].installed.filter((m) => m.id !== modId);
        }
      })
      .addCase(installFromFile.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(installFromFile.fulfilled, (state, action) => {
        state.loading = false;
        if (action.payload) {
          const { gameId, mod } = action.payload;
          if (!state.byGame[gameId]) {
            state.byGame[gameId] = { installed: [], conflicts: [] };
          }

          // Check if this is an update (same ID or same nexusModId)
          const existingIndex = state.byGame[gameId].installed.findIndex(
            (m) =>
              m.id === mod.id ||
              (mod.nexusModId && m.nexusModId === mod.nexusModId),
          );

          if (existingIndex !== -1) {
            // Replace existing mod (update case)
            const oldModId = state.byGame[gameId].installed[existingIndex].id;
            state.byGame[gameId].installed[existingIndex] = mod;
            // Clear update notification
            delete state.modUpdates[oldModId];
            delete state.modUpdates[mod.id];
          } else {
            // Add new mod
            state.byGame[gameId].installed.push(mod);
          }
        }
      })
      .addCase(installFromFile.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to install mod";
      })
      .addCase(deployMods.pending, (state) => {
        state.deploying = true;
        state.error = null;
      })
      .addCase(deployMods.fulfilled, (state) => {
        state.deploying = false;
      })
      .addCase(deployMods.rejected, (state, action) => {
        state.deploying = false;
        state.error = action.error.message || "Failed to deploy mods";
      })
      .addCase(purgeMods.pending, (state) => {
        state.deploying = true;
      })
      .addCase(purgeMods.fulfilled, (state) => {
        state.deploying = false;
      })
      .addCase(purgeMods.rejected, (state, action) => {
        state.deploying = false;
        state.error = action.error.message || "Failed to purge mods";
      })
      .addCase(disableAllMods.pending, (state) => {
        state.loading = true;
      })
      .addCase(disableAllMods.fulfilled, (state, action) => {
        state.loading = false;
        const { gameId } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId].installed.forEach((mod) => {
            mod.enabled = false;
          });
        }
      })
      .addCase(disableAllMods.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to disable mods";
      })
      .addCase(enableAllMods.pending, (state) => {
        state.loading = true;
      })
      .addCase(enableAllMods.fulfilled, (state, action) => {
        state.loading = false;
        const { gameId } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId].installed.forEach((mod) => {
            mod.enabled = true;
          });
        }
      })
      .addCase(enableAllMods.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to enable mods";
      })
      .addCase(uninstallAllMods.pending, (state) => {
        state.loading = true;
      })
      .addCase(uninstallAllMods.fulfilled, (state, action) => {
        state.loading = false;
        const { gameId } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId].installed = [];
        }
      })
      .addCase(uninstallAllMods.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to uninstall mods";
      })
      .addCase(removeFromCollection.fulfilled, (state, action) => {
        const { gameId, modId, collectionSlug } = action.payload;
        if (state.byGame[gameId]) {
          const mod = state.byGame[gameId].installed.find(
            (m) => m.id === modId,
          );
          if (mod && mod.collections) {
            // Remove the collection from the mod's collections array
            mod.collections = mod.collections.filter(
              (c) => c.collectionSlug !== collectionSlug,
            );
          }
        }
      })
      // Check single mod update
      .addCase(checkModUpdate.pending, (state, action) => {
        state.checkingUpdates[action.meta.arg.modId] = true;
      })
      .addCase(checkModUpdate.fulfilled, (state, action) => {
        const { modId, updateInfo } = action.payload;
        state.checkingUpdates[modId] = false;
        if (updateInfo.hasUpdate) {
          state.modUpdates[modId] = updateInfo;
        } else {
          delete state.modUpdates[modId];
        }
      })
      .addCase(checkModUpdate.rejected, (state, action) => {
        state.checkingUpdates[action.meta.arg.modId] = false;
      })
      // Check all mod updates
      .addCase(checkAllModUpdates.pending, (state, action) => {
        // Mark all mods as checking
        for (const mod of action.meta.arg.mods) {
          state.checkingUpdates[mod.modId] = true;
        }
      })
      .addCase(checkAllModUpdates.fulfilled, (state, action) => {
        const { results } = action.payload;
        // Clear all checking states and set update info
        for (const mod of action.meta.arg.mods) {
          state.checkingUpdates[mod.modId] = false;
        }
        for (const { modId, updateInfo } of results) {
          if (updateInfo.hasUpdate) {
            state.modUpdates[modId] = updateInfo;
          } else {
            delete state.modUpdates[modId];
          }
        }
      })
      .addCase(checkAllModUpdates.rejected, (state, action) => {
        for (const mod of action.meta.arg.mods) {
          state.checkingUpdates[mod.modId] = false;
        }
      });
  },
});

export const {
  setDeploying,
  clearError,
  modInstalled,
  clearModUpdate,
  clearAllModUpdates,
} = modsSlice.actions;
export default modsSlice.reducer;
