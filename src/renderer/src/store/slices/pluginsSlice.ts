import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { PluginInfo } from "@shared/types/mod";

export interface PluginsState {
  byGame: Record<string, PluginInfo[]>;
  loading: boolean;
  syncing: boolean;
  error: string | null;
}

const initialState: PluginsState = {
  byGame: {},
  loading: false,
  syncing: false,
  error: null,
};

export const loadPluginsForGame = createAsyncThunk(
  "plugins/loadForGame",
  async (gameId: string) => {
    const plugins = await window.electron.plugins.getForGame(gameId);
    return { gameId, plugins };
  },
);

export const scanAndSyncPlugins = createAsyncThunk(
  "plugins/scanAndSync",
  async (gameId: string) => {
    const result = await window.electron.plugins.scanAndSync(gameId);
    // Reload plugins after sync
    const plugins = await window.electron.plugins.getForGame(gameId);
    return { gameId, plugins, ...result };
  },
);

export const togglePluginEnabled = createAsyncThunk(
  "plugins/toggleEnabled",
  async ({
    gameId,
    filename,
    enabled,
  }: {
    gameId: string;
    filename: string;
    enabled: boolean;
  }) => {
    await window.electron.plugins.setEnabled(gameId, filename, enabled);
    return { gameId, filename, enabled };
  },
);

export const setPluginsEnabledBatch = createAsyncThunk(
  "plugins/setEnabledBatch",
  async ({
    gameId,
    plugins,
  }: {
    gameId: string;
    plugins: Array<{ filename: string; enabled: boolean }>;
  }) => {
    await window.electron.plugins.setEnabledBatch(gameId, plugins);
    return { gameId, plugins };
  },
);

export const updatePluginLoadOrder = createAsyncThunk(
  "plugins/updateLoadOrder",
  async ({ gameId, filenames }: { gameId: string; filenames: string[] }) => {
    await window.electron.plugins.setLoadOrder(gameId, filenames);
    return { gameId, filenames };
  },
);

export const syncPluginsToFile = createAsyncThunk(
  "plugins/syncToFile",
  async (gameId: string) => {
    await window.electron.plugins.syncToFile(gameId);
    return { gameId };
  },
);

export const enableAllPlugins = createAsyncThunk(
  "plugins/enableAll",
  async ({ gameId, filenames }: { gameId: string; filenames: string[] }) => {
    const plugins = filenames.map((filename) => ({ filename, enabled: true }));
    await window.electron.plugins.setEnabledBatch(gameId, plugins);
    return { gameId, filenames };
  },
);

export const disableAllPlugins = createAsyncThunk(
  "plugins/disableAll",
  async ({ gameId, filenames }: { gameId: string; filenames: string[] }) => {
    const plugins = filenames.map((filename) => ({ filename, enabled: false }));
    await window.electron.plugins.setEnabledBatch(gameId, plugins);
    return { gameId, filenames };
  },
);

const pluginsSlice = createSlice({
  name: "plugins",
  initialState,
  reducers: {
    clearPluginsError: (state) => {
      state.error = null;
    },
    clearGamePlugins: (state, action: PayloadAction<string>) => {
      delete state.byGame[action.payload];
    },
  },
  extraReducers: (builder) => {
    builder
      // Load plugins
      .addCase(loadPluginsForGame.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loadPluginsForGame.fulfilled, (state, action) => {
        state.loading = false;
        state.byGame[action.payload.gameId] = action.payload.plugins;
      })
      .addCase(loadPluginsForGame.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to load plugins";
      })

      // Scan and sync
      .addCase(scanAndSyncPlugins.pending, (state) => {
        state.syncing = true;
        state.error = null;
      })
      .addCase(scanAndSyncPlugins.fulfilled, (state, action) => {
        state.syncing = false;
        state.byGame[action.payload.gameId] = action.payload.plugins;
      })
      .addCase(scanAndSyncPlugins.rejected, (state, action) => {
        state.syncing = false;
        state.error = action.error.message || "Failed to scan plugins";
      })

      // Toggle enabled
      .addCase(togglePluginEnabled.fulfilled, (state, action) => {
        const { gameId, filename, enabled } = action.payload;
        const plugins = state.byGame[gameId];
        if (plugins) {
          const plugin = plugins.find(
            (p) => p.filename.toLowerCase() === filename.toLowerCase(),
          );
          if (plugin) {
            plugin.enabled = enabled;
          }
        }
      })

      // Batch enable/disable
      .addCase(setPluginsEnabledBatch.fulfilled, (state, action) => {
        const { gameId, plugins: changes } = action.payload;
        const statePlugins = state.byGame[gameId];
        if (statePlugins) {
          for (const change of changes) {
            const plugin = statePlugins.find(
              (p) => p.filename.toLowerCase() === change.filename.toLowerCase(),
            );
            if (plugin) {
              plugin.enabled = change.enabled;
            }
          }
        }
      })

      // Update load order
      .addCase(updatePluginLoadOrder.fulfilled, (state, action) => {
        const { gameId, filenames } = action.payload;
        const plugins = state.byGame[gameId];
        if (plugins) {
          // Update load order based on new order
          filenames.forEach((filename, index) => {
            const plugin = plugins.find(
              (p) => p.filename.toLowerCase() === filename.toLowerCase(),
            );
            if (plugin) {
              plugin.loadOrder = index;
            }
          });
          // Sort plugins by new load order
          plugins.sort((a, b) => a.loadOrder - b.loadOrder);
        }
      })

      // Sync to file
      .addCase(syncPluginsToFile.pending, (state) => {
        state.syncing = true;
      })
      .addCase(syncPluginsToFile.fulfilled, (state) => {
        state.syncing = false;
      })
      .addCase(syncPluginsToFile.rejected, (state, action) => {
        state.syncing = false;
        state.error = action.error.message || "Failed to sync plugins";
      })

      // Enable all
      .addCase(enableAllPlugins.fulfilled, (state, action) => {
        const { gameId, filenames } = action.payload;
        const plugins = state.byGame[gameId];
        if (plugins) {
          for (const filename of filenames) {
            const plugin = plugins.find(
              (p) => p.filename.toLowerCase() === filename.toLowerCase(),
            );
            if (plugin) {
              plugin.enabled = true;
            }
          }
        }
      })

      // Disable all
      .addCase(disableAllPlugins.fulfilled, (state, action) => {
        const { gameId, filenames } = action.payload;
        const plugins = state.byGame[gameId];
        if (plugins) {
          for (const filename of filenames) {
            const plugin = plugins.find(
              (p) => p.filename.toLowerCase() === filename.toLowerCase(),
            );
            if (plugin) {
              plugin.enabled = false;
            }
          }
        }
      });
  },
});

export const { clearPluginsError, clearGamePlugins } = pluginsSlice.actions;
export default pluginsSlice.reducer;
