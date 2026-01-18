import * as https from 'node:https';
import { logger } from '../utils/logger';
import { getDatabase } from '../database';
import { nexusOAuth } from './NexusOAuthService';
import type { NexusCredentials, NexusUser, NexusTokenResponse } from '@shared/types';

// Nexus API constants
const NEXUS_API_URL = 'https://api.nexusmods.com';
const APP_NAME = 'Nexus Mods Manager';
const APP_VERSION = '0.1.0';

// API response types
export interface NexusDownloadUrl {
  name: string;
  short_name: string;
  URI: string;
}

export interface NexusModInfo {
  mod_id: number;
  game_id: number;
  name: string;
  summary: string;
  description: string;
  version: string;
  author: string;
  uploaded_by: string;
  picture_url: string;
}

export interface NexusModFile {
  id: number[];
  uid: number;
  file_id: number;
  name: string;
  version: string;
  category_id: number;
  category_name: string;
  is_primary: boolean;
  size: number;
  file_name: string;
  uploaded_timestamp: number;
  mod_version: string;
  external_virus_scan_url: string;
  description: string;
  size_kb: number;
  size_in_bytes: number;
  changelog_html: string;
}

class NexusApiService {
  private credentials: NexusCredentials | null = null;

  /**
   * Load stored credentials from database
   */
  loadCredentials(): NexusCredentials | null {
    try {
      const db = getDatabase();
      const row = db.prepare('SELECT access_token, refresh_token, expires_at FROM auth LIMIT 1').get() as {
        access_token: string;
        refresh_token: string;
        expires_at: number;
      } | undefined;

      if (row) {
        this.credentials = {
          accessToken: row.access_token,
          refreshToken: row.refresh_token,
          expiresAt: row.expires_at,
        };
        logger.info('Loaded Nexus credentials from database');
        return this.credentials;
      }
    } catch (err) {
      logger.error('Failed to load credentials', { error: err });
    }
    return null;
  }

  /**
   * Save credentials to database
   */
  saveCredentials(credentials: NexusCredentials): void {
    try {
      const db = getDatabase();
      db.prepare('DELETE FROM auth').run();
      db.prepare(
        'INSERT INTO auth (access_token, refresh_token, expires_at) VALUES (?, ?, ?)'
      ).run(credentials.accessToken, credentials.refreshToken, credentials.expiresAt);
      this.credentials = credentials;
      logger.info('Saved Nexus credentials to database');
    } catch (err) {
      logger.error('Failed to save credentials', { error: err });
      throw err;
    }
  }

  /**
   * Clear stored credentials (logout)
   */
  clearCredentials(): void {
    try {
      const db = getDatabase();
      db.prepare('DELETE FROM auth').run();
      this.credentials = null;
      logger.info('Cleared Nexus credentials');
    } catch (err) {
      logger.error('Failed to clear credentials', { error: err });
    }
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated(): boolean {
    if (!this.credentials) {
      this.loadCredentials();
    }
    return this.credentials !== null;
  }

  /**
   * Get current user info
   */
  getCurrentUser(): NexusUser | null {
    if (!this.credentials) {
      this.loadCredentials();
    }
    if (!this.credentials) {
      return null;
    }
    try {
      return nexusOAuth.getUserFromToken(this.credentials.accessToken);
    } catch (err) {
      logger.error('Failed to decode user from token', { error: err });
      return null;
    }
  }

  /**
   * Login with OAuth
   */
  async login(): Promise<NexusUser> {
    const tokenResponse = await nexusOAuth.login();
    const credentials = this.tokenResponseToCredentials(tokenResponse);
    this.saveCredentials(credentials);
    return nexusOAuth.getUserFromToken(credentials.accessToken);
  }

  /**
   * Handle OAuth callback
   */
  async handleOAuthCallback(code: string, state: string): Promise<NexusUser> {
    const tokenResponse = await nexusOAuth.handleOAuthCallback(code, state);
    const credentials = this.tokenResponseToCredentials(tokenResponse);
    this.saveCredentials(credentials);
    return nexusOAuth.getUserFromToken(credentials.accessToken);
  }

  /**
   * Logout
   */
  logout(): void {
    this.clearCredentials();
  }

  /**
   * Get valid access token, refreshing if necessary
   */
  async getAccessToken(): Promise<string> {
    if (!this.credentials) {
      this.loadCredentials();
    }
    if (!this.credentials) {
      throw new Error('Not authenticated');
    }

    // Check if token needs refresh
    if (nexusOAuth.isExpired(this.credentials)) {
      logger.info('Access token expired, refreshing...');
      try {
        const tokenResponse = await nexusOAuth.refreshToken(this.credentials.refreshToken);
        const newCredentials = this.tokenResponseToCredentials(tokenResponse);
        this.saveCredentials(newCredentials);
      } catch (err) {
        logger.error('Failed to refresh token', { error: err });
        this.clearCredentials();
        throw new Error('Session expired. Please log in again.');
      }
    }

    return this.credentials!.accessToken;
  }

  /**
   * Get download URLs for a mod file
   */
  async getDownloadUrls(
    gameId: string,
    modId: number,
    fileId: number,
    key?: string,
    expires?: number
  ): Promise<NexusDownloadUrl[]> {
    const accessToken = await this.getAccessToken();

    // Build URL with optional NXM key
    let path = `/v1/games/${gameId}/mods/${modId}/files/${fileId}/download_link.json`;
    if (key && expires) {
      path += `?key=${encodeURIComponent(key)}&expires=${expires}`;
    }

    return this.apiRequest<NexusDownloadUrl[]>('GET', path, accessToken);
  }

  /**
   * Get mod info
   */
  async getModInfo(gameId: string, modId: number): Promise<NexusModInfo> {
    const accessToken = await this.getAccessToken();
    return this.apiRequest<NexusModInfo>('GET', `/v1/games/${gameId}/mods/${modId}.json`, accessToken);
  }

  /**
   * Get mod files
   */
  async getModFiles(gameId: string, modId: number): Promise<{ files: NexusModFile[] }> {
    const accessToken = await this.getAccessToken();
    return this.apiRequest<{ files: NexusModFile[] }>('GET', `/v1/games/${gameId}/mods/${modId}/files.json`, accessToken);
  }

  /**
   * Get specific file info
   */
  async getFileInfo(gameId: string, modId: number, fileId: number): Promise<NexusModFile> {
    const accessToken = await this.getAccessToken();
    return this.apiRequest<NexusModFile>('GET', `/v1/games/${gameId}/mods/${modId}/files/${fileId}.json`, accessToken);
  }

  private tokenResponseToCredentials(response: NexusTokenResponse): NexusCredentials {
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresAt: Date.now() + response.expires_in * 1000,
    };
  }

  private apiRequest<T>(method: string, path: string, accessToken: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, NEXUS_API_URL);

      const req = https.request(
        {
          hostname: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          method,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Application-Name': APP_NAME,
            'Application-Version': APP_VERSION,
            Accept: 'application/json',
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            if (res.statusCode === 401) {
              reject(new Error('Authentication failed. Please log in again.'));
              return;
            }

            if (res.statusCode === 403) {
              reject(new Error('Premium membership required for this feature.'));
              return;
            }

            if (res.statusCode === 429) {
              reject(new Error('Rate limit exceeded. Please wait before trying again.'));
              return;
            }

            if (res.statusCode !== 200) {
              try {
                const errData = JSON.parse(data);
                reject(new Error(errData.message || `API error: ${res.statusCode}`));
              } catch {
                reject(new Error(`API request failed with status ${res.statusCode}`));
              }
              return;
            }

            try {
              const result = JSON.parse(data);
              resolve(result as T);
            } catch (err) {
              reject(new Error('Failed to parse API response'));
            }
          });
        }
      );

      req.on('error', reject);
      req.end();
    });
  }
}

// Export singleton instance
export const nexusApi = new NexusApiService();
