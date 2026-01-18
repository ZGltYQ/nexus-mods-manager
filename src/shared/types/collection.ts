// Collection types for Nexus Mods API

export interface CollectionModFile {
  modId: number;
  fileId: number;
  name: string;
  version: string;
  size: number;
  uri: string;
  game: {
    domainName: string;
  };
  mod: {
    name: string;
    author: string;
    summary: string;
    pictureUrl: string;
    version: string;
  };
}

// GraphQL response wraps file in a container object
export interface CollectionModFileWrapper {
  file: CollectionModFile;
}

export interface CollectionRevision {
  id: number;
  revisionNumber: number;
  downloadLink: string;
  fileSize: number;
  status: string;
  modFiles: CollectionModFileWrapper[];
  collection: {
    id: number;
    slug: string;
    name: string;
    description: string;
    summary: string;
    user: {
      name: string;
      avatar: string;
      memberId: number;
    };
    game: {
      domainName: string;
    };
    tileImage?: {
      url: string;
    };
    endorsements: number;
  };
}

export interface CollectionInfo {
  id: number;
  slug: string;
  name: string;
  description: string;
  summary: string;
  gameId: string;
  author: string;
  authorAvatar?: string;
  imageUrl?: string;
  endorsements: number;
  revisionNumber: number;
  totalMods: number;
  totalSize: number;
  mods: CollectionMod[];
}

export interface CollectionMod {
  modId: number;
  fileId: number;
  gameId: string;
  modName: string;
  fileName: string;
  fileSize: number;
  version: string;
  author: string;
  summary: string;
  imageUrl?: string;
  downloadUri?: string; // Direct download URL if available from collection
}

export interface CollectionInstallProgress {
  collectionId: number;
  collectionName: string;
  totalMods: number;
  completedMods: number;
  currentMod: string;
  status: 'fetching' | 'downloading' | 'installing' | 'completed' | 'error';
  error?: string;
}
