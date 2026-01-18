import { useNavigate } from 'react-router-dom';
import { useAppSelector, useAppDispatch } from '../store/hooks';
import { setActiveGame, detectGames, addManagedGame } from '../store/slices/gamesSlice';
import styles from './GamesPage.module.css';

export default function GamesPage(): JSX.Element {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { detected, managed, loading } = useAppSelector((state) => state.games);

  const handleGameClick = (gameId: string): void => {
    dispatch(setActiveGame(gameId));
    navigate(`/games/${gameId}/mods`);
  };

  const handleRefresh = (): void => {
    dispatch(detectGames());
  };

  const handleAddGame = async (gameId: string): Promise<void> => {
    const result = await dispatch(addManagedGame(gameId));
    if (addManagedGame.fulfilled.match(result) && result.payload) {
      dispatch(setActiveGame(gameId));
      navigate(`/games/${gameId}/mods`);
    }
  };

  // Find games that are detected but not yet managed
  // Filter by both id and steamAppId to avoid duplicates
  const unmanaged = detected.filter(
    (d) => !managed.some((m) => m.id === d.id || m.steamAppId === d.steamAppId)
  );

  // Helper to get Steam CDN image URL
  const getSteamImageUrl = (steamAppId: string): string => {
    return `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/header.jpg`;
  };

  return (
    <div className={styles.gamesPage}>
      <div className={styles.header}>
        <h1 className={styles.title}>Games</h1>
        <button
          className={styles.refreshButton}
          onClick={handleRefresh}
          disabled={loading}
        >
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            width="18"
            height="18"
            className={loading ? styles.spinning : ''}
          >
            <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
          </svg>
          Scan for Games
        </button>
      </div>

      {managed.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Managed Games</h2>
          <div className={styles.gameGrid}>
            {managed.map((game) => (
              <button
                key={game.id}
                className={styles.gameCard}
                onClick={() => handleGameClick(game.id)}
              >
                <div className={styles.gameImage}>
                  <img
                    src={getSteamImageUrl(game.steamAppId)}
                    alt={game.name}
                    onError={(e) => {
                      // Fallback to letter if image fails to load
                      e.currentTarget.style.display = 'none';
                      e.currentTarget.nextElementSibling?.classList.remove(styles.hidden);
                    }}
                  />
                  <span className={styles.hidden}>{game.name.charAt(0)}</span>
                </div>
                <div className={styles.gameInfo}>
                  <h3 className={styles.gameName}>{game.name}</h3>
                  <p className={styles.gameDetails}>
                    {game.protonPrefix ? 'Proton' : 'Native'} • Steam
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {unmanaged.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Available Games</h2>
          <p className={styles.sectionDescription}>
            These games were detected on your system. Add them to start managing mods.
          </p>
          <div className={styles.gameGrid}>
            {unmanaged.map((game) => (
              <div key={game.id} className={styles.gameCard}>
                <div className={styles.gameImage}>
                  <img
                    src={getSteamImageUrl(game.steamAppId)}
                    alt={game.name}
                    onError={(e) => {
                      // Fallback to letter if image fails to load
                      e.currentTarget.style.display = 'none';
                      e.currentTarget.nextElementSibling?.classList.remove(styles.hidden);
                    }}
                  />
                  <span className={styles.hidden}>{game.name.charAt(0)}</span>
                </div>
                <div className={styles.gameInfo}>
                  <h3 className={styles.gameName}>{game.name}</h3>
                  <p className={styles.gameDetails}>
                    {game.protonPrefix ? 'Proton' : 'Native'} • Steam
                  </p>
                  <button
                    className={styles.addButton}
                    onClick={() => handleAddGame(game.id)}
                  >
                    Add Game
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {managed.length === 0 && unmanaged.length === 0 && !loading && (
        <div className={styles.emptyState}>
          <svg viewBox="0 0 24 24" fill="currentColor" width="64" height="64">
            <path d="M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" />
          </svg>
          <h2>No Games Found</h2>
          <p>
            We couldn't detect any supported games. Make sure Steam is installed
            and you have some supported games.
          </p>
          <button className={styles.primaryButton} onClick={handleRefresh}>
            Scan Again
          </button>
        </div>
      )}

      {loading && (
        <div className={styles.loadingState}>
          <div className={styles.spinner}></div>
          <span>Scanning for games...</span>
        </div>
      )}
    </div>
  );
}
