import { app, BrowserWindow, shell } from "electron";
import path from "path";
import { electronApp, optimizer, is } from "@electron-toolkit/utils";
import { ensureAppDirectories, getAppPaths } from "./utils/paths";
import { logger } from "./utils/logger";
import { initializeDatabase, closeDatabase } from "./database";
import { registerIpcHandlers } from "./ipc/handlers";
import { handleNxmProtocol } from "./services/NxmProtocolHandler";

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: "Nexus Mods Manager",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: "deny" };
  });

  // Load the renderer
  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  // Open DevTools in development
  if (is.dev) {
    mainWindow.webContents.openDevTools();
  }
}

async function initialize(): Promise<void> {
  logger.initialize(is.dev ? "debug" : "info");
  logger.info("Starting Nexus Mods Manager");

  // Ensure directories exist
  await ensureAppDirectories();
  logger.info("App directories initialized", { paths: getAppPaths() });

  // Initialize database
  initializeDatabase();

  // Register IPC handlers
  registerIpcHandlers();
}

// Handle single instance lock
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    // Handle NXM protocol from second instance
    const nxmUrl = commandLine.find((arg) => arg.startsWith("nxm://"));
    if (nxmUrl && mainWindow) {
      handleNxmProtocol(nxmUrl, mainWindow);
    }

    // Focus the window
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    // Set app user model id for Windows (not needed for Linux but good practice)
    electronApp.setAppUserModelId("com.nexus-mods-manager");

    // Watch for shortcuts on dev
    app.on("browser-window-created", (_, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    await initialize();
    createWindow();

    // Handle NXM protocol on startup
    const nxmUrl = process.argv.find((arg) => arg.startsWith("nxm://"));
    if (nxmUrl && mainWindow) {
      handleNxmProtocol(nxmUrl, mainWindow);
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // Register as protocol handler
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient("nxm", process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    }
  } else {
    app.setAsDefaultProtocolClient("nxm");
  }

  // Handle protocol on Linux
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (mainWindow) {
      handleNxmProtocol(url, mainWindow);
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      closeDatabase();
      logger.close();
      app.quit();
    }
  });

  app.on("before-quit", () => {
    closeDatabase();
    logger.close();
  });
}
