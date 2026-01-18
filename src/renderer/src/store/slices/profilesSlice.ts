import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type {
  Profile,
  CreateProfileRequest,
  UpdateProfileRequest,
} from "@shared/types";

export interface ProfilesState {
  byGame: Record<string, Profile[]>;
  activeProfile: Record<string, string>;
  loading: boolean;
  error: string | null;
}

const initialState: ProfilesState = {
  byGame: {},
  activeProfile: {},
  loading: false,
  error: null,
};

export const loadProfilesForGame = createAsyncThunk(
  "profiles/loadForGame",
  async (gameId: string) => {
    const profiles = await window.electron.profiles.getForGame(gameId);
    const active = await window.electron.profiles.getActive(gameId);
    return { gameId, profiles, activeId: active?.id || null };
  },
);

export const createProfile = createAsyncThunk(
  "profiles/create",
  async (request: CreateProfileRequest) => {
    return window.electron.profiles.create(request);
  },
);

export const updateProfile = createAsyncThunk(
  "profiles/update",
  async (request: UpdateProfileRequest) => {
    return window.electron.profiles.update(request);
  },
);

export const deleteProfile = createAsyncThunk(
  "profiles/delete",
  async ({ gameId, profileId }: { gameId: string; profileId: string }) => {
    await window.electron.profiles.delete(profileId);
    return { gameId, profileId };
  },
);

export const setActiveProfile = createAsyncThunk(
  "profiles/setActive",
  async ({ gameId, profileId }: { gameId: string; profileId: string }) => {
    await window.electron.profiles.setActive(gameId, profileId);
    return { gameId, profileId };
  },
);

const profilesSlice = createSlice({
  name: "profiles",
  initialState,
  reducers: {
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadProfilesForGame.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loadProfilesForGame.fulfilled, (state, action) => {
        state.loading = false;
        state.byGame[action.payload.gameId] = action.payload.profiles;
        if (action.payload.activeId) {
          state.activeProfile[action.payload.gameId] = action.payload.activeId;
        }
      })
      .addCase(loadProfilesForGame.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to load profiles";
      })
      .addCase(createProfile.fulfilled, (state, action) => {
        const profile = action.payload;
        if (!state.byGame[profile.gameId]) {
          state.byGame[profile.gameId] = [];
        }
        state.byGame[profile.gameId].push(profile);
      })
      .addCase(updateProfile.fulfilled, (state, action) => {
        const profile = action.payload;
        const profiles = state.byGame[profile.gameId];
        if (profiles) {
          const index = profiles.findIndex((p) => p.id === profile.id);
          if (index !== -1) {
            profiles[index] = profile;
          }
        }
      })
      .addCase(deleteProfile.fulfilled, (state, action) => {
        const { gameId, profileId } = action.payload;
        if (state.byGame[gameId]) {
          state.byGame[gameId] = state.byGame[gameId].filter(
            (p) => p.id !== profileId,
          );
        }
        if (state.activeProfile[gameId] === profileId) {
          delete state.activeProfile[gameId];
        }
      })
      .addCase(setActiveProfile.fulfilled, (state, action) => {
        state.activeProfile[action.payload.gameId] = action.payload.profileId;
      });
  },
});

export const { clearError } = profilesSlice.actions;
export default profilesSlice.reducer;
