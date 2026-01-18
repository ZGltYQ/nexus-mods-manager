import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppSelector, useAppDispatch } from '../store/hooks';
import { detectGames, addManagedGame } from '../store/slices/gamesSlice';
import { addToast } from '../store/slices/toastSlice';
import styles from './DashboardPage.module.css';

export default function DashboardPage(): JSX.Element {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { detected, managed, loading } = useAppSelector((state) => state.games);
  const { queue } = useAppSelector((state) => state.downloads);
  const [showGamePicker, setShowGamePicker] = useState(false);

  const totalMods = Object.values(useAppSelector((state) => state.mods.byGame)).reduce(
    (sum, game) => sum + game.installed.length,
    0
  );

  // Filter out already managed games from detected list
  const availableGames = detected.filter(
    (game) => !managed.some((m) => m.id === game.id)
  );

  const handleAddGame = async (gameId: string, gameName: string): Promise<void> => {
    try {
      await dispatch(addManagedGame(gameId)).unwrap();
      dispatch(addToast({ type: 'success', message: `Added ${gameName} to managed games` }));
      setShowGamePicker(false);
    } catch (error) {
      dispatch(addToast({ type: 'error', message: `Failed to add game: ${error}` }));
    }
  };

  const handleScanGames = (): void => {
    dispatch(detectGames());
    dispatch(addToast({ type: 'info', message: 'Scanning for games...' }));
  };

  return (
    <div className={styles.dashboard}>
      <h1 className={styles.title}>Dashboard</h1>

      <div className={styles.stats}>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{managed.length}</div>
          <div className={styles.statLabel}>Managed Games</div>
        </div>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{totalMods}</div>
          <div className={styles.statLabel}>Installed Mods</div>
        </div>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{queue.length}</div>
          <div className={styles.statLabel}>Downloads</div>
        </div>
        <div className={styles.statCard}>
          <div className={styles.statValue}>{detected.length}</div>
          <div className={styles.statLabel}>Detected Games</div>
        </div>
      </div>

      <div className={styles.sections}>
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Quick Actions</h2>
          <div className={styles.actions}>
            <button className={styles.actionButton} onClick={() => setShowGamePicker(true)}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
              <span>Add Game</span>
            </button>
            <button className={styles.actionButton} onClick={handleScanGames} disabled={loading}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
                <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
              </svg>
              <span>Scan for Games</span>
            </button>
            <button className={styles.actionButton} onClick={() => navigate('/games')}>
              <svg viewBox="0 0 24 24" fill="currentColor" width="24" height="24">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
              </svg>
              <span>Manage Games</span>
            </button>
          </div>
        </section>

        {/* Game picker modal */}
        {showGamePicker && (
          <div className={styles.modal} onClick={() => setShowGamePicker(false)}>
            <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
              <h3>Add Game</h3>
              {availableGames.length === 0 ? (
                <p className={styles.noGames}>No more games available to add. Try scanning for games.</p>
              ) : (
                <ul className={styles.gameList}>
                  {availableGames.map((game) => (
                    <li key={game.id} className={styles.gameItem}>
                      <span>{game.name}</span>
                      <button
                        className={styles.addButton}
                        onClick={() => handleAddGame(game.id, game.name)}
                      >
                        Add
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button className={styles.closeButton} onClick={() => setShowGamePicker(false)}>
                Close
              </button>
            </div>
          </div>
        )}

        {detected.length > 0 && managed.length === 0 && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Getting Started</h2>
            <div className={styles.gettingStarted}>
              <p>
                We detected <strong>{detected.length} supported games</strong> on your system.
                Add them to start managing mods!
              </p>
              <ul className={styles.detectedList}>
                {detected.slice(0, 5).map((game) => (
                  <li key={game.id} className={styles.detectedGame}>
                    <span>{game.name}</span>
                    <button
                      className={styles.addButton}
                      onClick={() => handleAddGame(game.id, game.name)}
                    >
                      Add
                    </button>
                  </li>
                ))}
              </ul>
              {detected.length > 5 && (
                <p className={styles.moreGames}>
                  And {detected.length - 5} more games...
                </p>
              )}
            </div>
          </section>
        )}

        {loading && (
          <section className={styles.section}>
            <div className={styles.loading}>
              <div className={styles.spinner}></div>
              <span>Scanning for games...</span>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
