import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { DetectedGame, ManagedGame } from "@shared/types";

export interface GamesState {
  detected: DetectedGame[];
  managed: ManagedGame[];
  activeGameId: string | null;
  loading: boolean;
  error: string | null;
}

const initialState: GamesState = {
  detected: [],
  managed: [],
  activeGameId: null,
  loading: false,
  error: null,
};

export const detectGames = createAsyncThunk("games/detect", async () => {
  const detected = await window.electron.games.detectSteam();
  const managed = await window.electron.games.getAllManaged();
  return { detected, managed };
});

export const addManagedGame = createAsyncThunk(
  "games/addManaged",
  async (gameId: string) => {
    return window.electron.games.addManaged(gameId);
  },
);

export const removeManagedGame = createAsyncThunk(
  "games/removeManaged",
  async (gameId: string) => {
    await window.electron.games.removeManaged(gameId);
    return gameId;
  },
);

const gamesSlice = createSlice({
  name: "games",
  initialState,
  reducers: {
    setActiveGame: (state, action: PayloadAction<string | null>) => {
      state.activeGameId = action.payload;
    },
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(detectGames.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(detectGames.fulfilled, (state, action) => {
        state.loading = false;
        state.detected = action.payload.detected;
        state.managed = action.payload.managed;
      })
      .addCase(detectGames.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to detect games";
      })
      .addCase(addManagedGame.fulfilled, (state, action) => {
        if (action.payload) {
          state.managed.push(action.payload);
        }
      })
      .addCase(removeManagedGame.fulfilled, (state, action) => {
        state.managed = state.managed.filter((g) => g.id !== action.payload);
        if (state.activeGameId === action.payload) {
          state.activeGameId = null;
        }
      });
  },
});

export const { setActiveGame, clearError } = gamesSlice.actions;
export default gamesSlice.reducer;
