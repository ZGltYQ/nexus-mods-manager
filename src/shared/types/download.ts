export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'extracting'
  | 'completed'
  | 'error';

export interface Download {
  id: string;
  gameId: string;
  nexusModId: number;
  nexusFileId: number;
  modName: string;
  fileName: string;
  fileSize: number;
  version?: string;
  author?: string;
  url: string;
  status: DownloadStatus;
  bytesDownloaded: number;
  tempPath?: string;
  finalPath?: string;
  addedAt: number;
  completedAt?: number;
  errorMessage?: string;
}

export interface DownloadProgress {
  downloadId: string;
  bytesDownloaded: number;
  totalBytes: number;
  speed: number;
  eta: number;
  percentage: number;
}

export interface DownloadRequest {
  gameId: string;
  nexusModId: number;
  nexusFileId: number;
  modName: string;
  fileName: string;
  fileSize: number;
  version?: string;
  author?: string;
  nxmUrl?: string;
  key?: string;
  expires?: number;
  // Collection tracking
  collectionId?: number;
  collectionSlug?: string;
  collectionName?: string;
}

export interface CompletedDownload extends Download {
  status: 'completed';
  finalPath: string;
  completedAt: number;
}

// NXM URL types matching Vortex implementation
export type NxmType = 'mod' | 'collection' | 'oauth' | 'premium';

export interface NxmLinkBase {
  type: NxmType;
  gameId: string;
  key?: string;
  expires?: number;
  userId?: number;
}

export interface NxmModLink extends NxmLinkBase {
  type: 'mod';
  modId: number;
  fileId: number;
}

export interface NxmCollectionLink extends NxmLinkBase {
  type: 'collection';
  collectionSlug: string;
  revisionNumber: number;
}

export interface NxmOAuthLink {
  type: 'oauth';
  gameId: 'oauth';
  code: string;
  state: string;
}

export interface NxmPremiumLink {
  type: 'premium';
  gameId: 'premium';
}

export type NxmLink = NxmModLink | NxmCollectionLink | NxmOAuthLink | NxmPremiumLink;
