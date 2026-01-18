export interface Profile {
  id: string;
  gameId: string;
  name: string;
  enabledMods: string[];
  loadOrder: string[];
  createdAt: number;
  updatedAt: number;
  isDefault: boolean;
}

export interface ProfileMod {
  profileId: string;
  modId: string;
  enabled: boolean;
  loadOrder: number;
}

export interface CreateProfileRequest {
  gameId: string;
  name: string;
  copyFrom?: string;
}

export interface UpdateProfileRequest {
  id: string;
  name?: string;
  enabledMods?: string[];
  loadOrder?: string[];
}
