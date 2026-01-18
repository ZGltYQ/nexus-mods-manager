import { createSlice, createAsyncThunk, PayloadAction } from "@reduxjs/toolkit";
import type { NexusUser } from "@shared/types";

export interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: NexusUser | null;
  error: string | null;
}

const initialState: AuthState = {
  isAuthenticated: false,
  isLoading: true, // Start loading to check auth status
  user: null,
  error: null,
};

// Check if user is authenticated on startup
export const checkAuth = createAsyncThunk("auth/checkAuth", async () => {
  const user = await window.electron.auth.getUser();
  return user;
});

// Login with OAuth
export const login = createAsyncThunk(
  "auth/login",
  async (_, { rejectWithValue }) => {
    try {
      const user = await window.electron.auth.login();
      return user;
    } catch (error: any) {
      return rejectWithValue(error.message || "Login failed");
    }
  },
);

// Logout
export const logout = createAsyncThunk("auth/logout", async () => {
  await window.electron.auth.logout();
});

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    // Check auth
    builder.addCase(checkAuth.pending, (state) => {
      state.isLoading = true;
    });
    builder.addCase(
      checkAuth.fulfilled,
      (state, action: PayloadAction<NexusUser | null>) => {
        state.isLoading = false;
        state.user = action.payload;
        state.isAuthenticated = action.payload !== null;
      },
    );
    builder.addCase(checkAuth.rejected, (state) => {
      state.isLoading = false;
      state.isAuthenticated = false;
      state.user = null;
    });

    // Login
    builder.addCase(login.pending, (state) => {
      state.isLoading = true;
      state.error = null;
    });
    builder.addCase(
      login.fulfilled,
      (state, action: PayloadAction<NexusUser>) => {
        state.isLoading = false;
        state.user = action.payload;
        state.isAuthenticated = true;
        state.error = null;
      },
    );
    builder.addCase(login.rejected, (state, action) => {
      state.isLoading = false;
      state.error = (action.payload as string) || "Login failed";
    });

    // Logout
    builder.addCase(logout.fulfilled, (state) => {
      state.isAuthenticated = false;
      state.user = null;
      state.error = null;
    });
  },
});

export const { clearError } = authSlice.actions;
export default authSlice.reducer;
