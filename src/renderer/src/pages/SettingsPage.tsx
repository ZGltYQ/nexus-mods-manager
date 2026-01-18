import { useAppSelector, useAppDispatch } from "../store/hooks";
import { updateSettings } from "../store/slices/settingsSlice";
import styles from "./SettingsPage.module.css";

export default function SettingsPage(): JSX.Element {
  const dispatch = useAppDispatch();
  const { settings, paths, loading } = useAppSelector(
    (state) => state.settings,
  );

  if (loading || !settings) {
    return (
      <div className={styles.settingsPage}>
        <div className={styles.loadingState}>
          <div className={styles.spinner}></div>
          <span>Loading settings...</span>
        </div>
      </div>
    );
  }

  const handleThemeChange = (theme: "light" | "dark" | "system"): void => {
    dispatch(updateSettings({ appearance: { theme } }));
  };

  const handleMaxDownloadsChange = (value: number): void => {
    if (settings) {
      dispatch(
        updateSettings({
          general: { ...settings.general, maxConcurrentDownloads: value },
        }),
      );
    }
  };

  return (
    <div className={styles.settingsPage}>
      <h1 className={styles.title}>Settings</h1>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Appearance</h2>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>Theme</h3>
            <p className={styles.settingDescription}>
              Choose how Nexus Mods Manager looks
            </p>
          </div>
          <div className={styles.themeButtons}>
            <button
              className={`${styles.themeButton} ${settings.appearance.theme === "light" ? styles.active : ""}`}
              onClick={() => handleThemeChange("light")}
            >
              Light
            </button>
            <button
              className={`${styles.themeButton} ${settings.appearance.theme === "dark" ? styles.active : ""}`}
              onClick={() => handleThemeChange("dark")}
            >
              Dark
            </button>
            <button
              className={`${styles.themeButton} ${settings.appearance.theme === "system" ? styles.active : ""}`}
              onClick={() => handleThemeChange("system")}
            >
              System
            </button>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Downloads</h2>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>Maximum Concurrent Downloads</h3>
            <p className={styles.settingDescription}>
              Number of files to download simultaneously
            </p>
          </div>
          <select
            className={styles.select}
            value={settings.general.maxConcurrentDownloads}
            onChange={(e) =>
              handleMaxDownloadsChange(parseInt(e.target.value, 10))
            }
          >
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3">3</option>
            <option value="4">4</option>
            <option value="5">5</option>
          </select>
        </div>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>Auto-deploy on Install</h3>
            <p className={styles.settingDescription}>
              Automatically deploy mods after installation
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={settings.general.autoDeployOnInstall}
              onChange={(e) =>
                dispatch(
                  updateSettings({
                    general: {
                      ...settings.general,
                      autoDeployOnInstall: e.target.checked,
                    },
                  }),
                )
              }
            />
            <span className={styles.toggleSlider}></span>
          </label>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Nexus Mods</h2>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>Show NSFW Content</h3>
            <p className={styles.settingDescription}>
              Display adult content in mod listings
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={settings.nexus.showNsfwContent}
              onChange={(e) =>
                dispatch(
                  updateSettings({
                    nexus: { showNsfwContent: e.target.checked },
                  }),
                )
              }
            />
            <span className={styles.toggleSlider}></span>
          </label>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Proton / Linux Compatibility</h2>
        <p className={styles.sectionDescription}>
          Settings to ensure mods work correctly with Steam Proton on Linux
        </p>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>
              Use File Copies Instead of Symlinks
            </h3>
            <p className={styles.settingDescription}>
              Copy mod files instead of creating symlinks. Required for
              Proton/Wine compatibility.
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={settings.proton?.useCopyMode ?? true}
              onChange={(e) =>
                dispatch(
                  updateSettings({
                    proton: {
                      ...settings.proton,
                      useCopyMode: e.target.checked,
                    },
                  }),
                )
              }
            />
            <span className={styles.toggleSlider}></span>
          </label>
        </div>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>
              Auto-Install VC Runtime for SKSE
            </h3>
            <p className={styles.settingDescription}>
              Automatically install vcruntime140.dll when SKSE mods are
              detected. Required for SKSE plugins to work.
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={settings.proton?.autoInstallVcruntime ?? true}
              onChange={(e) =>
                dispatch(
                  updateSettings({
                    proton: {
                      ...settings.proton,
                      autoInstallVcruntime: e.target.checked,
                    },
                  }),
                )
              }
            />
            <span className={styles.toggleSlider}></span>
          </label>
        </div>
        <div className={styles.settingRow}>
          <div className={styles.settingInfo}>
            <h3 className={styles.settingName}>Handle Case Sensitivity</h3>
            <p className={styles.settingDescription}>
              Deploy textures/meshes to both case variants (e.g., both Textures/
              and textures/) to ensure all mods work on case-sensitive Linux
              filesystems.
            </p>
          </div>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={settings.proton?.handleCaseSensitivity ?? true}
              onChange={(e) =>
                dispatch(
                  updateSettings({
                    proton: {
                      ...settings.proton,
                      handleCaseSensitivity: e.target.checked,
                    },
                  }),
                )
              }
            />
            <span className={styles.toggleSlider}></span>
          </label>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Paths</h2>
        <div className={styles.pathsList}>
          <div className={styles.pathItem}>
            <span className={styles.pathLabel}>Downloads</span>
            <code className={styles.pathValue}>{paths?.downloads}</code>
          </div>
          <div className={styles.pathItem}>
            <span className={styles.pathLabel}>Staging</span>
            <code className={styles.pathValue}>{paths?.staging}</code>
          </div>
          <div className={styles.pathItem}>
            <span className={styles.pathLabel}>Database</span>
            <code className={styles.pathValue}>{paths?.database}</code>
          </div>
          <div className={styles.pathItem}>
            <span className={styles.pathLabel}>Logs</span>
            <code className={styles.pathValue}>{paths?.logs}</code>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>About</h2>
        <div className={styles.about}>
          <p>
            <strong>Nexus Mods Manager</strong> - A Linux-native mod manager for
            Steam/Proton games.
          </p>
          <p className={styles.version}>Version 0.1.0</p>
          <div className={styles.links}>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                window.electron.app.openExternal(
                  "https://github.com/your-repo/nexus-mods-manager",
                );
              }}
            >
              GitHub
            </a>
            <span>•</span>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                window.electron.app.openExternal("https://www.nexusmods.com");
              }}
            >
              Nexus Mods
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
