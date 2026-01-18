import { NavLink, useNavigate } from 'react-router-dom';
import { useAppSelector, useAppDispatch } from '../../store/hooks';
import { setActiveGame } from '../../store/slices/gamesSlice';
import styles from './Sidebar.module.css';

interface SidebarProps {
  collapsed: boolean;
}

export default function Sidebar({ collapsed }: SidebarProps): JSX.Element {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { managed, activeGameId } = useAppSelector((state) => state.games);

  const handleGameClick = (gameId: string): void => {
    dispatch(setActiveGame(gameId));
    navigate(`/games/${gameId}/mods`);
  };

  return (
    <aside className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}>
      <div className={styles.logo}>
        <span className={styles.logoIcon}>N</span>
        {!collapsed && <span className={styles.logoText}>Nexus Mods Manager</span>}
      </div>

      <nav className={styles.nav}>
        <NavLink
          to="/"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.active : ''}`
          }
        >
          <svg className={styles.icon} viewBox="0 0 24 24" fill="currentColor">
            <path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z" />
          </svg>
          {!collapsed && <span>Dashboard</span>}
        </NavLink>

        <NavLink
          to="/games"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.active : ''}`
          }
        >
          <svg className={styles.icon} viewBox="0 0 24 24" fill="currentColor">
            <path d="M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" />
          </svg>
          {!collapsed && <span>Games</span>}
        </NavLink>

        <NavLink
          to="/downloads"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.active : ''}`
          }
        >
          <svg className={styles.icon} viewBox="0 0 24 24" fill="currentColor">
            <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
          </svg>
          {!collapsed && <span>Downloads</span>}
        </NavLink>

        <NavLink
          to="/settings"
          className={({ isActive }) =>
            `${styles.navItem} ${isActive ? styles.active : ''}`
          }
        >
          <svg className={styles.icon} viewBox="0 0 24 24" fill="currentColor">
            <path d="M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
          </svg>
          {!collapsed && <span>Settings</span>}
        </NavLink>
      </nav>

      {managed.length > 0 && (
        <div className={styles.gamesSection}>
          {!collapsed && <div className={styles.sectionTitle}>Managed Games</div>}
          <div className={styles.gamesList}>
            {managed.map((game) => (
              <button
                key={game.id}
                className={`${styles.gameItem} ${activeGameId === game.id ? styles.activeGame : ''}`}
                onClick={() => handleGameClick(game.id)}
                title={game.name}
              >
                <div className={styles.gameIcon}>
                  {game.name.charAt(0).toUpperCase()}
                </div>
                {!collapsed && <span className={styles.gameName}>{game.name}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
