import { configureStore } from '@reduxjs/toolkit';
import gamesReducer from './slices/gamesSlice';
import modsReducer from './slices/modsSlice';
import downloadsReducer from './slices/downloadsSlice';
import profilesReducer from './slices/profilesSlice';
import settingsReducer from './slices/settingsSlice';
import uiReducer from './slices/uiSlice';
import toastReducer from './slices/toastSlice';
import authReducer from './slices/authSlice';
import pluginsReducer from './slices/pluginsSlice';

export const store = configureStore({
  reducer: {
    games: gamesReducer,
    mods: modsReducer,
    downloads: downloadsReducer,
    profiles: profilesReducer,
    settings: settingsReducer,
    ui: uiReducer,
    toast: toastReducer,
    auth: authReducer,
    plugins: pluginsReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: false,
    }),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
