import type { BrowserWindow } from 'electron';
import { logger } from '../utils/logger';
import type { NxmLink, NxmModLink, NxmCollectionLink, NxmOAuthLink, NxmPremiumLink } from '@shared/types';

// Regular expressions matching Vortex implementation
const MOD_URL_PATTERN = /\/mods\/(\d+)\/files\/(\d+)/i;
const COLLECTION_URL_PATTERN = /\/collections\/(\w+)\/revisions\/(\d+|latest)/i;

export function parseNxmUrl(url: string): NxmLink | null {
  try {
    const parsed = new URL(url);

    if (parsed.protocol !== 'nxm:') {
      logger.warn('Invalid NXM protocol', { url });
      return null;
    }

    const gameId = parsed.hostname;
    const pathname = parsed.pathname;

    // Extract common query params
    const key = parsed.searchParams.get('key') || undefined;
    const expiresStr = parsed.searchParams.get('expires');
    const expires = expiresStr ? parseInt(expiresStr, 10) : undefined;
    const userIdStr = parsed.searchParams.get('user_id');
    const userId = userIdStr ? parseInt(userIdStr, 10) : undefined;

    // Check for mod URL: /mods/{modId}/files/{fileId}
    const modMatches = pathname.match(MOD_URL_PATTERN);
    if (modMatches && modMatches.length === 3) {
      const modId = parseInt(modMatches[1], 10);
      const fileId = parseInt(modMatches[2], 10);

      if (isNaN(modId) || isNaN(fileId)) {
        logger.warn('Invalid mod or file ID in NXM URL', { url, modId, fileId });
        return null;
      }

      const modLink: NxmModLink = {
        type: 'mod',
        gameId,
        modId,
        fileId,
        key,
        expires,
        userId,
      };

      logger.info('Parsed NXM mod link', { gameId, modId, fileId });
      return modLink;
    }

    // Check for collection URL: /collections/{slug}/revisions/{revision}
    const collMatches = pathname.match(COLLECTION_URL_PATTERN);
    if (collMatches && collMatches.length === 3) {
      const collectionSlug = collMatches[1];
      const revisionStr = collMatches[2];
      const revisionNumber = revisionStr === 'latest' ? -1 : parseInt(revisionStr, 10);

      const collectionLink: NxmCollectionLink = {
        type: 'collection',
        gameId,
        collectionSlug,
        revisionNumber,
        key,
        expires,
        userId,
      };

      logger.info('Parsed NXM collection link', { gameId, collectionSlug, revisionNumber });
      return collectionLink;
    }

    // Check for OAuth callback: nxm://oauth/callback?code=xxx&state=xxx
    if (gameId === 'oauth' && pathname === '/callback') {
      const code = parsed.searchParams.get('code');
      const state = parsed.searchParams.get('state');

      if (!code || !state) {
        logger.warn('Invalid OAuth callback URL', { url });
        return null;
      }

      const oauthLink: NxmOAuthLink = {
        type: 'oauth',
        gameId: 'oauth',
        code,
        state,
      };

      logger.info('Parsed NXM OAuth callback');
      return oauthLink;
    }

    // Check for premium URL: nxm://premium
    if (gameId === 'premium') {
      const premiumLink: NxmPremiumLink = {
        type: 'premium',
        gameId: 'premium',
      };

      logger.info('Parsed NXM premium link');
      return premiumLink;
    }

    logger.warn('Unknown NXM URL format', { url, gameId, pathname });
    return null;
  } catch (err) {
    logger.error('Failed to parse NXM URL', { url, error: err });
    return null;
  }
}

export function handleNxmProtocol(url: string, mainWindow: BrowserWindow): void {
  logger.info('Received NXM protocol URL', { url });

  const nxmLink = parseNxmUrl(url);
  if (!nxmLink) {
    logger.warn('Failed to parse NXM URL');
    return;
  }

  // Send to renderer process
  mainWindow.webContents.send('nxm:received', nxmLink);

  // Bring window to front
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}
