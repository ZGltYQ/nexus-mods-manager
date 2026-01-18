import fs from "fs/promises";
import path from "path";
import { spawn, ChildProcess } from "child_process";
import { EventEmitter } from "events";
import { logger } from "../utils/logger";
import { getDatabase } from "../database";

export interface AnimationEngine {
  name: "pandora" | "nemesis";
  displayName: string;
  executablePath: string;
  version?: string;
}

export interface AnimationBuildProgress {
  stage: "detecting" | "starting" | "building" | "complete" | "error";
  message: string;
  percent?: number;
  engine?: string;
}

export interface AnimationBuildResult {
  success: boolean;
  engine: string;
  message: string;
  logPath?: string;
  duration?: number;
}

/**
 * Service to detect and run animation behavior engines (Pandora, Nemesis)
 * for Skyrim and other Bethesda games
 */
class AnimationBuildService extends EventEmitter {
  private runningProcess: ChildProcess | null = null;

  /**
   * Detect available animation engines for a game
   */
  async detectEngines(gameId: string): Promise<AnimationEngine[]> {
    const db = getDatabase();
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;

    if (!game) {
      throw new Error(`Game not found: ${gameId}`);
    }

    const installPath = game.install_path as string;
    const dataPath = path.join(installPath, "Data");
    const engines: AnimationEngine[] = [];

    // Check for Pandora Behaviour Engine+
    const pandoraPaths = [
      path.join(dataPath, "Pandora Behaviour Engine+.exe"),
      path.join(dataPath, "Pandora_Engine", "Pandora Behaviour Engine+.exe"),
      path.join(dataPath, "Pandora_Engine", "Pandora.exe"),
    ];

    for (const pandoraPath of pandoraPaths) {
      try {
        await fs.access(pandoraPath);
        logger.info("Detected Pandora Behaviour Engine", { path: pandoraPath });
        engines.push({
          name: "pandora",
          displayName: "Pandora Behaviour Engine+",
          executablePath: pandoraPath,
        });
        break;
      } catch {
        // Not found at this path
      }
    }

    // Check for Nemesis Unlimited Behavior Engine
    const nemesisPaths = [
      path.join(
        dataPath,
        "Nemesis_Engine",
        "Nemesis Unlimited Behavior Engine.exe",
      ),
      path.join(
        dataPath,
        "Nemesis PCEA",
        "Nemesis Unlimited Behavior Engine.exe",
      ),
    ];

    for (const nemesisPath of nemesisPaths) {
      try {
        await fs.access(nemesisPath);
        logger.info("Detected Nemesis Unlimited Behavior Engine", {
          path: nemesisPath,
        });
        engines.push({
          name: "nemesis",
          displayName: "Nemesis Unlimited Behavior Engine",
          executablePath: nemesisPath,
        });
        break;
      } catch {
        // Not found at this path
      }
    }

    return engines;
  }

  /**
   * Build animations using the specified engine or auto-detect the best one
   */
  async buildAnimations(
    gameId: string,
    engineName?: "pandora" | "nemesis",
  ): Promise<AnimationBuildResult> {
    const startTime = Date.now();

    // Detect available engines
    const engines = await this.detectEngines(gameId);

    if (engines.length === 0) {
      throw new Error(
        "No animation engine detected. Please install Pandora Behaviour Engine+ or Nemesis.",
      );
    }

    // Select engine (prefer Pandora as it has better Linux support)
    let engine: AnimationEngine;
    if (engineName) {
      const found = engines.find((e) => e.name === engineName);
      if (!found) {
        throw new Error(
          `${engineName} not found. Available: ${engines.map((e) => e.name).join(", ")}`,
        );
      }
      engine = found;
    } else {
      // Auto-select: prefer Pandora over Nemesis for better Wine/Proton compatibility
      engine = engines.find((e) => e.name === "pandora") || engines[0];
    }

    this.emit("progress", {
      stage: "starting",
      message: `Starting ${engine.displayName}...`,
      engine: engine.name,
    } as AnimationBuildProgress);

    // Get game info for Proton prefix
    const db = getDatabase();
    const game = db
      .prepare("SELECT * FROM games WHERE id = ?")
      .get(gameId) as Record<string, unknown>;
    const protonPrefix = game.proton_prefix as string | null;
    const installPath = game.install_path as string;

    try {
      await this.runEngine(engine, installPath, protonPrefix);

      const duration = Date.now() - startTime;

      return {
        success: true,
        engine: engine.displayName,
        message: `Animation build completed successfully in ${Math.round(duration / 1000)}s`,
        logPath: path.join(installPath, "Data", "Engine.log"),
        duration,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        success: false,
        engine: engine.displayName,
        message: `Build failed: ${errorMessage}`,
        duration: Date.now() - startTime,
      };
    }
  }

  /**
   * Run the animation engine with proper Wine/Proton support
   */
  private async runEngine(
    engine: AnimationEngine,
    _gamePath: string,
    protonPrefix: string | null,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      this.emit("progress", {
        stage: "building",
        message: `Running ${engine.displayName}...`,
        engine: engine.name,
      } as AnimationBuildProgress);

      // Build command based on engine type
      const args: string[] = [];

      if (engine.name === "pandora") {
        // Pandora supports headless mode with -autorun -autoclose
        args.push("-autorun", "-autoclose");
      }
      // Nemesis doesn't support headless mode well, it will open the GUI

      // Determine how to run the engine
      let command: string;
      let spawnArgs: string[];
      const env: Record<string, string> = { ...process.env } as Record<
        string,
        string
      >;

      if (protonPrefix) {
        // Running on Linux with Proton/Wine
        // Try to use protontricks or direct wine
        const pfxPath = path.join(protonPrefix, "pfx");
        env["WINEPREFIX"] = pfxPath;
        env["WINEDLLOVERRIDES"] = "mscoree=native"; // For .NET apps

        // Use wine directly (user should have wine or proton-ge wine in PATH)
        command = "wine";
        spawnArgs = [engine.executablePath, ...args];
      } else {
        // Native Windows or direct execution
        command = engine.executablePath;
        spawnArgs = args;
      }

      // Set working directory to engine's directory
      const cwd = path.dirname(engine.executablePath);

      logger.info("Running animation engine", {
        command,
        args: spawnArgs,
        cwd,
        hasProtonPrefix: !!protonPrefix,
      });

      const proc = spawn(command, spawnArgs, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      this.runningProcess = proc;

      let stdout = "";
      let stderr = "";

      proc.stdout?.on("data", (data) => {
        const output = data.toString();
        stdout += output;

        // Parse progress from output
        if (output.includes("Patching")) {
          this.emit("progress", {
            stage: "building",
            message: "Patching behavior files...",
            engine: engine.name,
            percent: 50,
          } as AnimationBuildProgress);
        } else if (output.includes("Complete") || output.includes("SUCCESS")) {
          this.emit("progress", {
            stage: "building",
            message: "Finalizing...",
            engine: engine.name,
            percent: 90,
          } as AnimationBuildProgress);
        }
      });

      proc.stderr?.on("data", (data) => {
        stderr += data.toString();
        logger.debug("Animation engine stderr", { output: data.toString() });
      });

      proc.on("error", (err) => {
        this.runningProcess = null;
        logger.error("Failed to start animation engine", {
          error: err.message,
        });
        reject(
          new Error(`Failed to start ${engine.displayName}: ${err.message}`),
        );
      });

      proc.on("close", (code) => {
        this.runningProcess = null;

        if (code === 0) {
          this.emit("progress", {
            stage: "complete",
            message: "Build complete!",
            engine: engine.name,
            percent: 100,
          } as AnimationBuildProgress);
          resolve();
        } else {
          // Check for common errors
          let errorMsg = `Process exited with code ${code}`;

          if (stderr.includes(".NET") || stderr.includes("dotnet")) {
            errorMsg =
              ".NET runtime not found. Please install .NET Desktop Runtime 8.0 using protontricks.";
          } else if (stderr.includes("wine")) {
            errorMsg =
              "Wine error - try installing required dependencies with winetricks.";
          } else if (stderr) {
            errorMsg = stderr.substring(0, 500);
          }

          logger.error("Animation engine failed", { code, stdout, stderr });
          reject(new Error(errorMsg));
        }
      });

      // Set timeout for engine to complete (10 minutes max)
      const timeout = setTimeout(
        () => {
          if (this.runningProcess) {
            this.runningProcess.kill();
            this.runningProcess = null;
            reject(new Error("Build timed out after 10 minutes"));
          }
        },
        10 * 60 * 1000,
      );

      proc.on("close", () => {
        clearTimeout(timeout);
      });
    });
  }

  /**
   * Cancel a running build
   */
  cancelBuild(): boolean {
    if (this.runningProcess) {
      this.runningProcess.kill();
      this.runningProcess = null;
      return true;
    }
    return false;
  }

  /**
   * Check if a build is currently running
   */
  isBuilding(): boolean {
    return this.runningProcess !== null;
  }

  /**
   * Check if animation mods require a behavior build
   * Looks for animation files in Nemesis_Engine or SKSE/Plugins/OStim
   */
  async requiresBuild(gameId: string): Promise<boolean> {
    const db = getDatabase();
    const game = db.prepare("SELECT * FROM games WHERE id = ?").get(gameId) as
      | Record<string, unknown>
      | undefined;

    if (!game) {
      return false;
    }

    const installPath = game.install_path as string;
    const dataPath = path.join(installPath, "Data");

    // Check for indicators that animations need building:
    // 1. Nemesis_Engine folder with animation patches
    const nemesisPath = path.join(dataPath, "Nemesis_Engine", "mod");
    try {
      const mods = await fs.readdir(nemesisPath);
      if (mods.length > 0) {
        // Check if output files exist
        const outputPath = path.join(
          dataPath,
          "meshes",
          "actors",
          "character",
          "behaviors",
          "0_Master.hkx",
        );
        try {
          await fs.access(outputPath);
          // Output exists, check if it's older than source mods
          const outputStat = await fs.stat(outputPath);
          for (const mod of mods) {
            const modPath = path.join(nemesisPath, mod);
            const modStat = await fs.stat(modPath);
            if (modStat.mtime > outputStat.mtime) {
              logger.debug("Animation rebuild needed: mod newer than output", {
                mod,
              });
              return true;
            }
          }
          return false; // Output is up to date
        } catch {
          // Output doesn't exist, build needed
          return true;
        }
      }
    } catch {
      // No Nemesis_Engine folder
    }

    // 2. OStim animations without behavior output
    const ostimAnimsPath = path.join(
      dataPath,
      "meshes",
      "actors",
      "character",
      "animations",
      "OStim",
    );
    try {
      await fs.access(ostimAnimsPath);
      // OStim animations exist, check for behavior output
      const behaviorPath = path.join(
        dataPath,
        "meshes",
        "actors",
        "character",
        "behaviors",
        "0_Master.hkx",
      );
      try {
        await fs.access(behaviorPath);
        return false; // Already built
      } catch {
        return true; // Need to build
      }
    } catch {
      // No OStim animations
    }

    return false;
  }
}

export const animationBuildService = new AnimationBuildService();
