// OAuth token response from Nexus
export interface NexusTokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

// Decoded JWT access token structure
export interface NexusJWTPayload {
  sub: string;
  iat: number;
  exp: number;
  iss: string;
  jti: string;
  user: {
    id: number;
    username: string;
    email: string;
    membership_roles: string[];
    premium_expiry?: number;
    avatar?: string;
  };
}

// Stored credentials
export interface NexusCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

// User info from Nexus
export interface NexusUser {
  id: number;
  username: string;
  email: string;
  isPremium: boolean;
  premiumExpiry?: number;
  avatar?: string;
  // Legacy fields for compatibility
  userId?: number;
  name?: string;
}

// Stored credentials
export interface NexusCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

// Auth state for renderer
export interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: NexusUser | null;
  error: string | null;
}

// OAuth2 PKCE types
export interface OAuthConfig {
  clientId: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userInfoEndpoint: string;
  redirectUri: string;
  scope: string;
}

export interface NexusApiError {
  code: string;
  message: string;
  statusCode?: number;
}

// Login request/response for IPC
export interface LoginRequest {
  // Empty - login initiates OAuth flow
}

export interface LoginResponse {
  success: boolean;
  user?: NexusUser;
  error?: string;
}

// For compatibility with ipc.ts
export type LoginResult = LoginResponse;
export type OAuthCredentials = NexusCredentials;
