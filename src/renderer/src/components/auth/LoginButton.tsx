import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { login, logout } from '../../store/slices/authSlice';
import { addToast } from '../../store/slices/toastSlice';
import styles from './LoginButton.module.css';

export default function LoginButton(): JSX.Element {
  const dispatch = useAppDispatch();
  const { isAuthenticated, isLoading, user } = useAppSelector((state) => state.auth);

  const handleLogin = async (): Promise<void> => {
    try {
      await dispatch(login()).unwrap();
      dispatch(addToast({
        type: 'success',
        message: 'Successfully logged in to Nexus Mods!',
        duration: 5000,
      }));
    } catch (error: any) {
      dispatch(addToast({
        type: 'error',
        message: `Login failed: ${error}`,
        duration: 8000,
      }));
    }
  };

  const handleLogout = (): void => {
    dispatch(logout());
    dispatch(addToast({
      type: 'info',
      message: 'Logged out of Nexus Mods',
      duration: 3000,
    }));
  };

  if (isLoading) {
    return (
      <div className={styles.container}>
        <span className={styles.loading}>Loading...</span>
      </div>
    );
  }

  if (isAuthenticated && user) {
    return (
      <div className={styles.container}>
        <div className={styles.userInfo}>
          {user.avatar && (
            <img src={user.avatar} alt={user.username} className={styles.avatar} />
          )}
          <span className={styles.username}>{user.username}</span>
          {user.isPremium && <span className={styles.premium}>Premium</span>}
        </div>
        <button onClick={handleLogout} className={styles.logoutButton}>
          Logout
        </button>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <button onClick={handleLogin} className={styles.loginButton}>
        Login to Nexus
      </button>
    </div>
  );
}
