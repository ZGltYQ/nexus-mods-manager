import * as http from 'node:http';
import * as https from 'node:https';
import * as crypto from 'node:crypto';
import * as querystring from 'node:querystring';
import { v4 as uuidv4 } from 'uuid';
import { shell } from 'electron';
import { logger } from '../utils/logger';
import type { NexusTokenResponse, NexusCredentials, NexusUser, NexusJWTPayload } from '@shared/types';

// Nexus OAuth constants
const NEXUS_OAUTH_URL = 'https://users.nexusmods.com/oauth';
const OAUTH_CLIENT_ID = 'vortex_loopback'; // Use same client ID as Vortex
const OAUTH_REDIRECT_BASE = 'http://127.0.0.1';

interface PendingAuth {
  state: string;
  verifier: string;
  port: number;
  resolve: (token: NexusTokenResponse) => void;
  reject: (error: Error) => void;
}

class NexusOAuthService {
  private server: http.Server | null = null;
  private pendingAuths: Map<string, PendingAuth> = new Map();

  /**
   * Start OAuth login flow
   * Opens browser to Nexus login page and waits for callback
   */
  async login(): Promise<NexusTokenResponse> {
    return new Promise(async (resolve, reject) => {
      try {
        // Generate PKCE verifier and challenge
        const state = uuidv4();
        const verifier = this.generateCodeVerifier();
        const challenge = this.generateCodeChallenge(verifier);

        // Start local server to receive callback
        const port = await this.startServer();

        // Store pending auth
        this.pendingAuths.set(state, {
          state,
          verifier,
          port,
          resolve,
          reject,
        });

        // Build authorization URL
        const authUrl = this.buildAuthorizationUrl(challenge, state, port);

        logger.info('Opening Nexus OAuth login', { authUrl });

        // Open browser
        await shell.openExternal(authUrl);
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Handle OAuth callback from NXM protocol
   * nxm://oauth/callback?code=xxx&state=xxx
   */
  async handleOAuthCallback(code: string, state: string): Promise<NexusTokenResponse> {
    const pending = this.pendingAuths.get(state);
    if (!pending) {
      throw new Error('No pending OAuth request for this state');
    }

    try {
      const token = await this.exchangeCodeForToken(code, pending.verifier, pending.port);
      pending.resolve(token);
      this.pendingAuths.delete(state);
      return token;
    } catch (err) {
      pending.reject(err as Error);
      this.pendingAuths.delete(state);
      throw err;
    }
  }

  /**
   * Refresh an expired access token
   */
  async refreshToken(refreshToken: string): Promise<NexusTokenResponse> {
    const request = {
      grant_type: 'refresh_token',
      client_id: OAUTH_CLIENT_ID,
      refresh_token: refreshToken,
    };

    return this.postTokenRequest(request);
  }

  /**
   * Decode and extract user info from JWT token
   */
  decodeToken(accessToken: string): NexusJWTPayload {
    const parts = accessToken.split('.');
    if (parts.length !== 3) {
      throw new Error('Invalid JWT token format');
    }

    const payload = Buffer.from(parts[1], 'base64').toString('utf-8');
    return JSON.parse(payload);
  }

  /**
   * Extract user info from token
   */
  getUserFromToken(accessToken: string): NexusUser {
    const payload = this.decodeToken(accessToken);
    const roles = payload.user.membership_roles || [];

    return {
      id: payload.user.id,
      username: payload.user.username,
      email: payload.user.email,
      isPremium: roles.includes('premium') || roles.includes('lifetimepremium') || roles.includes('supporter'),
      premiumExpiry: payload.user.premium_expiry,
      avatar: payload.user.avatar,
    };
  }

  /**
   * Check if credentials are expired
   */
  isExpired(credentials: NexusCredentials): boolean {
    // Add 60 second buffer
    return Date.now() >= credentials.expiresAt - 60000;
  }

  private generateCodeVerifier(): string {
    // Generate random bytes and convert to base64
    return crypto.randomBytes(32).toString('base64url');
  }

  private generateCodeChallenge(verifier: string): string {
    // SHA256 hash of verifier, base64url encoded
    return crypto.createHash('sha256').update(verifier).digest('base64url');
  }

  private buildAuthorizationUrl(challenge: string, state: string, port: number): string {
    const params = {
      response_type: 'code',
      scope: 'openid profile email',
      code_challenge_method: 'S256',
      client_id: OAUTH_CLIENT_ID,
      redirect_uri: `${OAUTH_REDIRECT_BASE}:${port}`,
      state,
      code_challenge: challenge,
    };

    return `${NEXUS_OAUTH_URL}/authorize?${querystring.stringify(params)}`;
  }

  private async startServer(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server = http
        .createServer((req, res) => this.handleHttpRequest(req, res))
        .listen(0, '127.0.0.1')
        .on('error', reject)
        .on('listening', () => {
          const addr = this.server!.address() as { port: number };
          logger.info('OAuth callback server started', { port: addr.port });
          resolve(addr.port);
        });
    });
  }

  private stopServer(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
      logger.info('OAuth callback server stopped');
    }
  }

  private handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const error = url.searchParams.get('error');
    const errorDescription = url.searchParams.get('error_description');

    if (error) {
      const pending = state ? this.pendingAuths.get(state) : null;
      if (pending) {
        pending.reject(new Error(errorDescription || error));
        this.pendingAuths.delete(state!);
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(this.makeResultPage(false, errorDescription || error));
      this.stopServer();
      return;
    }

    if (code && state) {
      const pending = this.pendingAuths.get(state);
      if (pending) {
        this.exchangeCodeForToken(code, pending.verifier, pending.port)
          .then((token) => {
            pending.resolve(token);
            this.pendingAuths.delete(state);
          })
          .catch((err) => {
            pending.reject(err);
            this.pendingAuths.delete(state);
          });
      }

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(this.makeResultPage(true));
      this.stopServer();
      return;
    }

    res.writeHead(400);
    res.end('Invalid callback');
  }

  private async exchangeCodeForToken(code: string, verifier: string, port: number): Promise<NexusTokenResponse> {
    const request = {
      grant_type: 'authorization_code',
      client_id: OAUTH_CLIENT_ID,
      redirect_uri: `${OAUTH_REDIRECT_BASE}:${port}`,
      code,
      code_verifier: verifier,
    };

    return this.postTokenRequest(request);
  }

  private async postTokenRequest(request: Record<string, string>): Promise<NexusTokenResponse> {
    const requestStr = querystring.stringify(request);

    return new Promise((resolve, reject) => {
      const url = new URL(`${NEXUS_OAUTH_URL}/token`);
      const req = https.request(
        {
          hostname: url.hostname,
          port: url.port || 443,
          path: url.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'Content-Length': Buffer.byteLength(requestStr),
          },
        },
        (res) => {
          let responseStr = '';
          res.on('data', (chunk) => (responseStr += chunk.toString()));
          res.on('end', () => {
            if (res.statusCode !== 200) {
              try {
                const errDetails = JSON.parse(responseStr);
                reject(new Error(`OAuth error: ${errDetails.error} - ${errDetails.error_description}`));
              } catch {
                reject(new Error(`OAuth request failed with status ${res.statusCode}`));
              }
              return;
            }

            try {
              const token = JSON.parse(responseStr) as NexusTokenResponse;
              logger.info('OAuth token received', { tokenType: token.token_type, expiresIn: token.expires_in });
              resolve(token);
            } catch (err) {
              reject(new Error('Failed to parse token response'));
            }
          });
        }
      );

      req.on('error', reject);
      req.write(requestStr);
      req.end();
    });
  }

  private makeResultPage(success: boolean, error?: string): string {
    const title = success ? 'Login Successful!' : 'Login Failed';
    const message = success
      ? 'You can close this window and return to Nexus Mods Manager.'
      : `Error: ${error || 'Unknown error'}. Please try again.`;

    return `<!DOCTYPE html>
<html>
<head>
  <title>${title}</title>
  <meta http-equiv="refresh" content="5; url=https://www.nexusmods.com/" />
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      color: white;
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      margin: 0;
    }
    .container {
      text-align: center;
      padding: 2rem;
    }
    h1 { color: ${success ? '#4ade80' : '#f87171'}; }
    p { color: #9ca3af; }
    a { color: #d98f40; }
  </style>
</head>
<body>
  <div class="container">
    <h1>${title}</h1>
    <p>${message}</p>
    <p>Redirecting to <a href="https://www.nexusmods.com/">Nexus Mods</a>...</p>
  </div>
</body>
</html>`;
  }
}

// Export singleton instance
export const nexusOAuth = new NexusOAuthService();
