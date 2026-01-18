import * as https from 'node:https';
import { logger } from '../utils/logger';
import { nexusApi } from './NexusApiService';
import type { CollectionInfo, CollectionMod, CollectionRevision, CollectionModFileWrapper } from '@shared/types';

// Nexus GraphQL API endpoint
const NEXUS_GRAPHQL_URL = 'https://api.nexusmods.com/v2/graphql';

// GraphQL query for fetching collection revision with mod files
// Based on Vortex's FULL_REVISION_INFO query structure
const COLLECTION_REVISION_QUERY = `
query GetCollectionRevision($slug: String!, $revisionNumber: Int) {
  collectionRevision(slug: $slug, revision: $revisionNumber) {
    id
    revisionNumber
    downloadLink
    fileSize
    status
    modFiles {
      file {
        modId
        fileId
        name
        version
        size
        uri
        game {
          domainName
        }
        mod {
          name
          author
          summary
          pictureUrl
          version
        }
      }
    }
    collection {
      id
      slug
      name
      description
      summary
      user {
        name
        avatar
        memberId
      }
      game {
        domainName
      }
      tileImage {
        url
      }
      endorsements
    }
  }
}
`;

class CollectionService {
  /**
   * Fetch collection revision data from Nexus GraphQL API
   */
  async getCollectionRevision(slug: string, revisionNumber?: number): Promise<CollectionRevision> {
    const accessToken = await nexusApi.getAccessToken();

    const variables: { slug: string; revisionNumber?: number } = { slug };
    if (revisionNumber !== undefined && revisionNumber > 0) {
      variables.revisionNumber = revisionNumber;
    }

    const response = await this.graphqlRequest<{
      collectionRevision: CollectionRevision;
    }>(COLLECTION_REVISION_QUERY, variables, accessToken);

    if (!response.collectionRevision) {
      throw new Error('Collection not found');
    }

    // Log full response to see all available data
    logger.info('Full collection revision response', {
      slug,
      revisionNumber: response.collectionRevision.revisionNumber,
      modCount: response.collectionRevision.modFiles?.length || 0,
      downloadLink: response.collectionRevision.downloadLink,
      fileSize: response.collectionRevision.fileSize,
      status: response.collectionRevision.status,
      // Log first mod file completely to see all fields
      firstModFile: response.collectionRevision.modFiles?.[0]
        ? JSON.stringify(response.collectionRevision.modFiles[0], null, 2)
        : 'none',
    });

    return response.collectionRevision;
  }

  /**
   * Parse collection revision into a simplified CollectionInfo object
   */
  parseCollectionInfo(revision: CollectionRevision): CollectionInfo {
    const collection = revision.collection;
    const modFiles = revision.modFiles || [];

    // Log raw modFiles to see what uri contains
    logger.info('Raw modFiles data sample', {
      sampleMod: modFiles[0] ? JSON.stringify(modFiles[0], null, 2) : 'none'
    });

    // modFiles contains { file: CollectionModFile } structure
    const mods: CollectionMod[] = modFiles.map((mfWrapper: CollectionModFileWrapper) => {
      const mf = mfWrapper.file;

      // Log uri field to see if it contains download URLs
      if (mf.uri) {
        logger.info('Mod file URI found', { modName: mf.mod?.name || mf.name, uri: mf.uri });
      }

      return {
        modId: mf.modId,
        fileId: mf.fileId,
        gameId: mf.game?.domainName || collection.game?.domainName || '',
        modName: mf.mod?.name || mf.name || `Mod ${mf.modId}`,
        fileName: mf.uri || mf.name || `mod_${mf.modId}_${mf.fileId}.zip`,
        fileSize: mf.size || 0,
        version: mf.version || mf.mod?.version || '',
        author: mf.mod?.author || '',
        summary: mf.mod?.summary || '',
        imageUrl: mf.mod?.pictureUrl,
        downloadUri: mf.uri, // Store the URI - might be a direct download link
      };
    });

    return {
      id: collection.id,
      slug: collection.slug,
      name: collection.name,
      description: collection.description || '',
      summary: collection.summary || '',
      gameId: collection.game?.domainName || '',
      author: collection.user?.name || 'Unknown',
      authorAvatar: collection.user?.avatar,
      imageUrl: collection.tileImage?.url,
      endorsements: collection.endorsements || 0,
      revisionNumber: revision.revisionNumber,
      totalMods: mods.length,
      totalSize: mods.reduce((sum, m) => sum + m.fileSize, 0),
      mods,
    };
  }

  /**
   * Get collection info with mod list from a collection slug
   * This is the main method for installing collections without premium
   */
  async getCollectionInfo(slug: string, revisionNumber?: number): Promise<CollectionInfo> {
    const revision = await this.getCollectionRevision(slug, revisionNumber);
    return this.parseCollectionInfo(revision);
  }

  /**
   * Make a GraphQL request to Nexus API
   */
  private graphqlRequest<T>(
    query: string,
    variables: Record<string, any>,
    accessToken: string
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ query, variables });

      const req = https.request(
        {
          hostname: new URL(NEXUS_GRAPHQL_URL).hostname,
          port: 443,
          path: '/v2/graphql',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            Authorization: `Bearer ${accessToken}`,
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

            if (res.statusCode !== 200) {
              try {
                const errData = JSON.parse(data);
                const message = errData.errors?.[0]?.message || errData.message || `GraphQL error: ${res.statusCode}`;
                reject(new Error(message));
              } catch {
                reject(new Error(`GraphQL request failed with status ${res.statusCode}`));
              }
              return;
            }

            try {
              const result = JSON.parse(data);
              if (result.errors && result.errors.length > 0) {
                reject(new Error(result.errors[0].message));
                return;
              }
              resolve(result.data as T);
            } catch (err) {
              reject(new Error('Failed to parse GraphQL response'));
            }
          });
        }
      );

      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }
}

// Export singleton instance
export const collectionService = new CollectionService();
