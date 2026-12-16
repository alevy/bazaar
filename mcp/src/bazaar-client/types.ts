export type App = {
  id: string;
  name: string;
  url: string;
  redirectUris: string[];
  ownerId: string;
  ownerType: "user" | "org";
};

export type Me = {
  id: string;
  name: string;
  email?: string;
  orgs: { id: string; name: string }[];
  /** Storage as Bazaar last recorded it. `limit` null: no limit. Absent when the server doesn't report it. */
  storage?: { own?: StorageUse; apps?: StorageUse };
};

export type StorageUse = { used: number; limit: number | null };

/** Filter in the Bazaar SDK's filter syntax, passed through to the server. */
export type Filter = Record<string, unknown>;
export type GranteeType = "user" | "team" | "org" | "group" | "any" | "admins";
export type PermissionType = "read" | "insert" | "update" | "delete";

export type Doc = { id: string; [k: string]: unknown };

export type Permission = {
  id: string;
  collectionName?: string;
  granteeType: GranteeType;
  granteeId?: string;
  types: PermissionType[];
  filter?: Filter;
};

export type Link = {
  id: string;
  /** `dataUri + "/l/" + id`; the server returns no URL. */
  url: string;
  permission: {
    collectionName?: string;
    types: PermissionType[];
    filter?: Filter;
  };
  description?: string;
  limit?: number;
};

export type GrantedPermission = {
  id: string;
  permissionId?: string;
  ownerId?: string;
  ownerHandle?: string;
  ownerName?: string;
  appId?: string;
  appName?: string;
  collectionName?: string;
  types?: PermissionType[];
  filter?: Filter;
};

export type Group = {
  id: string;
  label?: string;
  members?: string[];
};
