import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { AppSettings, AppPaths } from "@shared/types";

export interface SettingsState {
  settings: AppSettings | null;
  paths: AppPaths | null;
  loading: boolean;
  error: string | null;
}

const initialState: SettingsState = {
  settings: null,
  paths: null,
  loading: false,
  error: null,
};

export const loadSettings = createAsyncThunk("settings/load", async () => {
  const [settings, paths] = await Promise.all([
    window.electron.settings.get(),
    window.electron.settings.getPaths(),
  ]);
  return { settings, paths };
});

export const updateSettings = createAsyncThunk(
  "settings/update",
  async (settings: Partial<AppSettings>) => {
    await window.electron.settings.set(settings);
    return settings;
  },
);

const settingsSlice = createSlice({
  name: "settings",
  initialState,
  reducers: {
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadSettings.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loadSettings.fulfilled, (state, action) => {
        state.loading = false;
        state.settings = action.payload.settings;
        state.paths = action.payload.paths;
      })
      .addCase(loadSettings.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to load settings";
      })
      .addCase(updateSettings.fulfilled, (state, action) => {
        if (state.settings) {
          state.settings = {
            ...state.settings,
            ...action.payload,
            general: {
              ...state.settings.general,
              ...action.payload.general,
            },
            nexus: {
              ...state.settings.nexus,
              ...action.payload.nexus,
            },
            appearance: {
              ...state.settings.appearance,
              ...action.payload.appearance,
            },
            proton: {
              ...state.settings.proton,
              ...action.payload.proton,
            },
          };
        }
      });
  },
});

export const { clearError } = settingsSlice.actions;
export default settingsSlice.reducer;
