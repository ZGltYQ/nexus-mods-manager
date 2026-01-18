import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type {
  Download,
  DownloadProgress,
  DownloadRequest,
} from "@shared/types";

export interface DownloadsState {
  queue: Download[];
  active: Record<string, DownloadProgress>;
  history: Download[];
  loading: boolean;
  error: string | null;
}

const initialState: DownloadsState = {
  queue: [],
  active: {},
  history: [],
  loading: false,
  error: null,
};

export const loadDownloads = createAsyncThunk("downloads/load", async () => {
  const queue = await window.electron.downloads.getQueue();
  const history = await window.electron.downloads.getHistory();
  return { queue, history };
});

export const addDownload = createAsyncThunk(
  "downloads/add",
  async (request: DownloadRequest) => {
    const downloadId = await window.electron.downloads.add(request);
    return downloadId;
  },
);

export const pauseDownload = createAsyncThunk(
  "downloads/pause",
  async (downloadId: string) => {
    await window.electron.downloads.pause(downloadId);
    return downloadId;
  },
);

export const resumeDownload = createAsyncThunk(
  "downloads/resume",
  async (downloadId: string) => {
    await window.electron.downloads.resume(downloadId);
    return downloadId;
  },
);

export const cancelDownload = createAsyncThunk(
  "downloads/cancel",
  async (downloadId: string) => {
    await window.electron.downloads.cancel(downloadId);
    return downloadId;
  },
);

export const pauseAllDownloads = createAsyncThunk(
  "downloads/pauseAll",
  async (_, { getState }) => {
    const state = getState() as { downloads: DownloadsState };
    const activeDownloads = state.downloads.queue.filter(
      (d) => d.status === "downloading",
    );
    for (const download of activeDownloads) {
      await window.electron.downloads.pause(download.id);
    }
    return activeDownloads.map((d) => d.id);
  },
);

export const clearCompletedDownloads = createAsyncThunk(
  "downloads/clearCompleted",
  async () => {
    await window.electron.downloads.clearCompleted();
  },
);

const downloadsSlice = createSlice({
  name: "downloads",
  initialState,
  reducers: {
    updateProgress: (state, action: PayloadAction<DownloadProgress>) => {
      state.active[action.payload.downloadId] = action.payload;
    },
    downloadComplete: (
      state,
      action: PayloadAction<{ downloadId: string; path: string }>,
    ) => {
      const { downloadId } = action.payload;
      delete state.active[downloadId];
      const download = state.queue.find((d) => d.id === downloadId);
      if (download) {
        state.queue = state.queue.filter((d) => d.id !== downloadId);
        state.history.unshift({
          ...download,
          status: "completed",
          finalPath: action.payload.path,
          completedAt: Date.now(),
        });
      }
    },
    downloadError: (
      state,
      action: PayloadAction<{ downloadId: string; error: string }>,
    ) => {
      const { downloadId, error } = action.payload;
      delete state.active[downloadId];
      const download = state.queue.find((d) => d.id === downloadId);
      if (download) {
        download.status = "error";
        download.errorMessage = error;
      }
    },
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadDownloads.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loadDownloads.fulfilled, (state, action) => {
        state.loading = false;
        state.queue = action.payload.queue;
        state.history = action.payload.history;
      })
      .addCase(loadDownloads.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message || "Failed to load downloads";
      })
      .addCase(pauseDownload.fulfilled, (state, action) => {
        const download = state.queue.find((d) => d.id === action.payload);
        if (download) {
          download.status = "paused";
        }
      })
      .addCase(resumeDownload.fulfilled, (state, action) => {
        const download = state.queue.find((d) => d.id === action.payload);
        if (download) {
          download.status = "downloading";
        }
      })
      .addCase(cancelDownload.fulfilled, (state, action) => {
        state.queue = state.queue.filter((d) => d.id !== action.payload);
        delete state.active[action.payload];
      })
      .addCase(pauseAllDownloads.fulfilled, (state, action) => {
        for (const downloadId of action.payload) {
          const download = state.queue.find((d) => d.id === downloadId);
          if (download) {
            download.status = "paused";
          }
        }
      })
      .addCase(clearCompletedDownloads.fulfilled, (state) => {
        state.history = [];
      });
  },
});

export const { updateProgress, downloadComplete, downloadError, clearError } =
  downloadsSlice.actions;
export default downloadsSlice.reducer;
