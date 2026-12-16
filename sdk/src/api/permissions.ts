import { linkPath, bazaarUri } from "../constants/index.js";
import {
  type BasicLink,
  type GrantedPermission,
  type Link,
  type NewPermission,
  type PermissionTemplate,
  type SharingNotification,
  type SubscribeListener,
  NewPermissionGroup,
  GrantedPermissionsQuery,
  LinksQuery,
  PermissionsQuery,
} from "../types/index.js";
import { API } from "./raw.js";

/**
 * The class that encapsulates the permissions API
 * @internal
 */
export class PermissionsAPI {
  private api: API;
  private linkUri: string;

  /** Apps get this from `BazaarApp`. @hidden */
  constructor(api: API, uri: string) {
    this.api = api;
    this.linkUri = (uri || bazaarUri) + linkPath;
  }

  /**
   * Creates permission for a collection query and a user.
   * @param {NewPermission} permission "Specifies the permission to be created"
   * @param {SharingNotification} notification "Notifies the user, or the members of the team or org. Without it, nobody is notified"
   */
  async create(permission: NewPermission, notification?: SharingNotification) {
    return this.api.permissionsCreate(permission, notification);
  }

  /**
   * Lists permissions.
   * @param query - If no optional params are set, all permissions for the user are returned.
   * @returns All permissions are returned if no options are passed.
   */
  async list(query: PermissionsQuery = {}) {
    const res = await this.api.permissionsList(query);
    return res.data;
  }

  /**
   * Deletes permission with a given ID
   * @param permissionId - ID of the permission to delete
   */
  async delete(permissionId: string) {
    return this.api.permissionsDelete(permissionId);
  }

  /**
   * Links
   */
  public links = {
    /**
     * Creates a link
     */
    create: async (
      permission: PermissionTemplate,
      description: string = "",
      limit: number = 1,
    ) => {
      const { data: basicLink } = await this.api.linksCreate(
        permission,
        description,
        limit,
      );
      return { url: this.linkUri + basicLink.id, ...basicLink };
    },

    /**
     * Lists links
     */
    list: async (query: LinksQuery = {}): Promise<Link[]> => {
      const { data: basicLinks } = await this.api.linksList(query);
      const links: Link[] = [];
      for (const l of basicLinks) {
        links.push({ url: this.linkUri + l.id, ...l });
      }
      return links;
    },

    /**
     * Subscribes to links changes
     * @returns an unsubscribe function
     */
    subscribe: async (
      query: LinksQuery = {},
      listener: SubscribeListener<Link>,
    ) => {
      const newListener: SubscribeListener<BasicLink> = {};
      if (listener.onInitial) {
        newListener.onInitial = (doc: BasicLink) => {
          return listener.onInitial?.({ ...doc, url: this.linkUri + doc.id });
        };
      }
      if (listener.onAdd) {
        newListener.onAdd = (doc: BasicLink) => {
          return listener.onAdd?.({ ...doc, url: this.linkUri + doc.id });
        };
      }
      if (listener.onDelete) {
        newListener.onDelete = (doc: BasicLink) => {
          return listener.onDelete?.({ ...doc, url: this.linkUri + doc.id });
        };
      }
      if (listener.onChange) {
        newListener.onChange = (oldDoc: BasicLink, newDoc: BasicLink) => {
          return listener.onChange?.(
            { ...oldDoc, url: this.linkUri + oldDoc.id },
            { ...newDoc, url: this.linkUri + newDoc.id },
          );
        };
      }
      return this.api.linksSubscribe(query, newListener);
    },

    /**
     * Deletes a link
     */
    delete: async (linkId: string) => {
      return this.api.linksDelete(linkId);
    },
  };

  /**
   * Granted Permissions
   */
  public granted = {
    list: async (query: GrantedPermissionsQuery = {}) => {
      const res = await this.api.grantedPermissionsList(query);
      return res.data;
    },

    subscribe: async (
      query: GrantedPermissionsQuery = {},
      listener: SubscribeListener<GrantedPermission>,
    ) => {
      return this.api.grantedPermissionsSubscribe(query, listener);
    },

    delete: async (grantedPermissionId: string) => {
      return this.api.grantedPermissionsDelete(grantedPermissionId);
    },
  };

  /**
   * Groups
   */
  public groups = {
    /**
     * Get group by Id
     * @returns group for a given ID
     */
    get: async (groupId: string) => {
      const res = await this.api.groupsGet(groupId);
      return res.data;
    },
    /**
     * Lists groups
     * @returns a list of groups user is part of (in current app)
     */
    list: async () => {
      const res = await this.api.groupsList();
      return res.data;
    },

    /**
     * Creates a new group
     * Groups require at least one member.
     */
    create: async (group: NewPermissionGroup) => {
      return this.api.groupsCreate(group);
    },
    addMember: async (groupId: string, userId: string) => {
      return this.api.groupsAddMember(groupId, userId);
    },
    removeMember: async (groupId: string, userId: string) => {
      return this.api.groupsRemoveMember(groupId, userId);
    },

    delete: async (groupId: string) => {
      return this.api.groupsDelete(groupId);
    },
  };
}
