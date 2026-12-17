import type {
  APIOptions,
  Permission,
  NewPermission,
  SubscribeListener,
  BazaarMessage,
  Contact,
  User,
  GrantedPermission,
  PermissionTemplate,
  Doc,
  BasicLink,
  ContextOptions,
  CollectionGetAllOptions,
  CollectionQueryOptions,
  SharingNotification,
  Notification,
  CreateNotification,
  Org,
  OrgSummary,
  Team,
  PermissionGroup,
  LinksQuery,
  PermissionsQuery,
  GrantedPermissionsQuery,
  NewPermissionGroup,
  EmailMessage,
  CalendarInvite,
  PurchaseType,
  NewProduct,
  Purchase,
  ProductUpdate,
  Sale,
  MonetizationStatus,
  Product,
  ColumnDef,
  ColumnChanges,
  TableGetAllOptions,
  TableQueryOptions,
  BazaarFile,
  FileListResult,
  FileListOptions,
  FileMetadata,
  OnProgress,
} from "../types/index.js";
import { BazaarError, ErrorTypes, isNoAppUserError } from "../utils/index.js";
import { tokenKeyName } from "../constants/index.js";
import { Connection, Subscription } from "./connection.js";

/**
 * The class that encapsulates the low level data API
 * @internal
 */
export class API {
  /**
   * Version of the API
   */
  private version = "v1";

  /**
   * URI for the Data API, Bazaar's realtime data storage service.
   */
  private bazaarUri: string;

  /**
   * The Socket.IO connection to the Data API
   */
  connection: Connection;

  /**
   * Where a context's owner is now. Own data has no such thing.
   */
  private findOwner?: () => Promise<Connection>;

  /**
   * The look for the owner going on
   */
  private following?: Promise<boolean>;

  /**
   * Context options
   */
  private context: ContextOptions = {};

  /**
   * Open subscriptions
   */
  private subscriptions = new Set<Subscription<never>>();

  /**
   * Top-level window for org, social, and purchase management.
   * A cross-site iframe cannot see the dashboard session, and AuthKit
   * refuses to be framed, so these flows stay a first-party popup.
   */
  private modalWindow: Window | null = null;
  private modalWindowName = "bazaar-modal";
  private modalCloseTimer?: number;

  constructor(
    options: APIOptions,
    connection: Connection,
    findOwner?: () => Promise<Connection>,
  ) {
    this.bazaarUri = options.bazaarUri;
    if (options.context) {
      this.context = options.context;
    }
    this.connection = connection;
    this.findOwner = findOwner;
  }

  /**
   * The server holding this API's data
   */
  dataUri(): string {
    const uri = this.connection.uri();
    if (uri === null) {
      throw new BazaarError(
        ErrorTypes.Unspecified,
        "Uninitialized data API. Possible unauthenticated request",
      );
    }
    return uri;
  }

  private asyncEmit = async <T>(
    event: string,
    payload: unknown,
  ): Promise<T> => {
    try {
      return await this.connection.emit<T>(event, payload);
    } catch (e) {
      if (!(await this.followOwner(e))) throw e;
      return this.connection.emit<T>(event, payload);
    }
  };

  /**
   * After a DB wasn't there: its owner's data may have moved to another server. This
   * context and its subscriptions then go on there.
   *
   * @returns Whether it moved
   */
  private followOwner = (e: unknown): Promise<boolean> => {
    if (this.findOwner === undefined || !isNoAppUserError(e)) {
      return Promise.resolve(false);
    }
    this.following ??= this.moveToOwner(this.findOwner)
      .catch(() => false)
      .finally(() => {
        this.following = undefined;
      });
    return this.following;
  };

  private async moveToOwner(
    findOwner: () => Promise<Connection>,
  ): Promise<boolean> {
    const connection = await findOwner();
    const old = this.connection;
    if (connection === old) return false;

    const ownerId = this.context.ownerId!;
    connection.retainOwner(ownerId);
    try {
      await connection.emit(this.version + ":createContext", this.context);
    } catch (e) {
      connection.releaseOwner(ownerId);
      throw e;
    }
    this.connection = connection;
    await Promise.all(
      [...this.subscriptions].map((s) =>
        s.moveTo(connection).catch((e: unknown) => {
          console.error("Could not restore a subscription:", e);
        }),
      ),
    );
    old.releaseOwner(ownerId);
    return true;
  }

  /**
   * Subscribes to changes, which stays on over reconnects.
   *
   * @param load - Reads what the subscription watches
   * @returns An unsubscribe function
   */
  private async subscribe<T extends Doc>(
    subscribeEvent: string,
    unsubscribeEvent: string,
    payload: unknown,
    load: () => Promise<T[]>,
    listener: SubscribeListener<T>,
  ) {
    const subscription = new Subscription<T>(
      this.connection,
      this.version + subscribeEvent,
      this.version + unsubscribeEvent,
      payload,
      load,
      listener,
      this.followOwner,
    );
    try {
      await subscription.start();
    } catch (e) {
      if (!(await this.followOwner(e))) throw e;
      await subscription.moveTo(this.connection);
    }
    const tracked = subscription as unknown as Subscription<never>;
    this.subscriptions.add(tracked);
    return async () => {
      this.subscriptions.delete(tracked);
      return subscription.close();
    };
  }

  /**
   * Ends this API's subscriptions.
   */
  async closeSubscriptions(): Promise<void> {
    const subscriptions = [...this.subscriptions];
    this.subscriptions.clear();
    await Promise.all(subscriptions.map((s) => s.close().catch(() => {})));
  }

  /**
   * Create context
   *
   * @param options - An optional object for specifying query options.
   * @returns BazaarMessage
   */
  async createContext(
    options: ContextOptions = {},
  ): Promise<{ uri?: string; message: string }> {
    if (options.ownerId === undefined) {
      return { message: "Own user context exists" };
    }
    return this.asyncEmit<{ uri?: string; message: string }>(
      this.version + ":createContext",
      options,
    );
  }

  //
  // Collection API
  //

  /**
   * Gets a collection doc
   *
   * @param collectionName - The name of the collection to read
   * @param docId - The doc ID
   * @returns A document
   */
  async collectionGetOne<T extends Doc>(collectionName: string, docId: string) {
    const payload = { collectionName, docId };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: T | null }>(
      this.version + ":collection:getOne",
      payload,
    );
  }

  /**
   * Gets all collection documents for a given filter.
   *
   * @param collectionName - The name of the collection to read.
   * @param options - An optional object for specifying query options.
   * @returns An array of documents
   */
  async collectionGetAll<T extends Doc>(
    collectionName: string,
    options: CollectionGetAllOptions = {},
  ) {
    const payload = { collectionName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: T[] }>(
      this.version + ":collection:getAll",
      payload,
    );
  }

  /**
   * Subscribes to doc changes.
   *
   * @param collectionName - The name of the collection to subscribe to
   * @param docId - The document ID
   * @param listener - The callback function that receives document change events.
   * @returns An unsubscribe function
   */
  async collectionSubscribeOne<T extends Doc>(
    collectionName: string,
    docId: string,
    listener: SubscribeListener<T>,
  ) {
    const payload = { collectionName, docId };
    Object.assign(payload, this.context);

    return this.subscribe(
      ":collection:subscribeOne",
      ":collection:unsubscribe",
      payload,
      async () => {
        const { data } = await this.collectionGetOne<T>(collectionName, docId);
        return data === null ? [] : [data];
      },
      listener,
    );
  }

  /**
   * Subscribes to collection changes. Private by default, or public with read permission.
   *
   * @param collectionName - The name of the collection to subscribe to.
   * @param options - An optional object for specifying query options.
   * @param listener - The callback function that receives document change events.
   * @returns An unsubscribe function
   */
  async collectionSubscribeAll<T extends Doc>(
    collectionName: string,
    options: CollectionQueryOptions = {},
    listener: SubscribeListener<T>,
  ) {
    const payload = { collectionName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);

    return this.subscribe(
      ":collection:subscribeAll",
      ":collection:unsubscribe",
      payload,
      async () =>
        (await this.collectionGetAll<T>(collectionName, options)).data,
      listener,
    );
  }

  /**
   * Inserts a collection doc.
   *
   * @param collectionName - The name of the collection to operate on.
   * @param doc - The doc to insert.
   * @returns Where `data` is the array of new doc IDs (only generated IDs)
   */
  async collectionInsertOne(collectionName: string, doc: object) {
    const payload = { collectionName, doc };
    Object.assign(payload, this.context);

    return this.asyncEmit<{ id: string }>(
      this.version + ":collection:insertOne",
      payload,
    );
  }

  /**
   * Updates all collection docs, or a single doc if doc ID exists.
   *
   * @param collectionName - The name of the collection to operate on.
   * @param docId - ID of document to update
   * @param doc - Document changes
   */
  async collectionUpdateOne(
    collectionName: string,
    docId: string,
    doc: object,
  ) {
    const payload = { collectionName, docId, doc };
    Object.assign(payload, this.context);

    return this.asyncEmit<BazaarMessage>(
      this.version + ":collection:updateOne",
      payload,
    );
  }

  /**
   * Replaces a collection doc. Private by default, or public with insert, update, delete permissions.
   *
   * @param collectionName - The name of the collection to operate on.
   * @param docId - ID of document to replace.
   * @param doc - The new doc.
   */
  async collectionReplaceOne(
    collectionName: string,
    docId: string,
    doc: object,
  ) {
    const payload = { collectionName, docId, doc };
    Object.assign(payload, this.context);

    return this.asyncEmit<BazaarMessage>(
      this.version + ":collection:replaceOne",
      payload,
    );
  }

  /**
   * Deletes a doc
   *
   * @param collectionName - The name of the collection to operate on.
   * @param docId - ID of document to delete
   */
  async collectionDeleteOne(collectionName: string, docId: string) {
    const payload = { collectionName, docId };
    Object.assign(payload, this.context);

    return this.asyncEmit<BazaarMessage>(
      this.version + ":collection:deleteOne",
      payload,
    );
  }

  /**
   * Deletes all collection docs matching an optional filter.
   *
   * @param collectionName - The name of the collection to operate on.
   * @param options - An optional object for specifying query options.
   */
  async collectionDeleteAll(
    collectionName: string,
    options: CollectionQueryOptions = {},
  ) {
    const payload = { collectionName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);

    return this.asyncEmit<BazaarMessage>(
      this.version + ":collection:deleteAll",
      payload,
    );
  }

  //
  // Collections API
  //

  /**
   * Creates a collection.
   */
  async collectionsCreate(collectionName: string) {
    const payload = { collectionName };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":collections:create",
      payload,
    );
  }

  /**
   * Drops a collection.
   */
  async collectionsDrop(collectionName: string) {
    const payload = { collectionName };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":collections:drop",
      payload,
    );
  }

  /**
   * Lists all collection names.
   * @returns Where `data` is an array of collection names
   */
  async collectionsList() {
    return this.asyncEmit<{ data: string[] }>(
      this.version + ":collections:list",
      this.context,
    );
  }

  //
  // Tables API (DDL)
  //

  /**
   * Creates a table with the given columns.
   */
  async tablesCreate(tableName: string, columns: ColumnDef[]) {
    const payload = { tableName, columns };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:create",
      payload,
    );
  }

  /**
   * Drops a table.
   */
  async tablesDrop(tableName: string) {
    const payload = { tableName };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:drop",
      payload,
    );
  }

  /**
   * Lists all table names.
   * @returns Where `data` is an array of table names
   */
  async tablesList() {
    return this.asyncEmit<{ data: string[] }>(
      this.version + ":tables:list",
      this.context,
    );
  }

  /**
   * Describes a table's schema.
   * @returns Where `data` is an array of column definitions
   */
  async tablesDescribe(tableName: string) {
    const payload = { tableName };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: ColumnDef[] }>(
      this.version + ":tables:describe",
      payload,
    );
  }

  /**
   * Adds a column to an existing table.
   */
  async tablesAddColumn(tableName: string, column: ColumnDef) {
    const payload = { tableName, column };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:addColumn",
      payload,
    );
  }

  /**
   * Removes a column from a table.
   */
  async tablesRemoveColumn(tableName: string, columnName: string) {
    const payload = { tableName, columnName };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:removeColumn",
      payload,
    );
  }

  /**
   * Renames a column in a table.
   */
  async tablesRenameColumn(
    tableName: string,
    oldName: string,
    newName: string,
  ) {
    const payload = { tableName, oldName, newName };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:renameColumn",
      payload,
    );
  }

  /**
   * Alters a column's type, required flag, or default.
   */
  async tablesAlterColumn(
    tableName: string,
    columnName: string,
    changes: ColumnChanges,
  ) {
    const payload = { tableName, columnName, changes };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":tables:alterColumn",
      payload,
    );
  }

  //
  // Table API (Row CRUD)
  //

  /**
   * Gets a table row by ID.
   */
  async tableGetOne<T extends Doc>(tableName: string, rowId: string) {
    const payload = { tableName, rowId };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: T | null }>(
      this.version + ":table:getOne",
      payload,
    );
  }

  /**
   * Gets all table rows matching options.
   */
  async tableGetAll<T extends Doc>(
    tableName: string,
    options: TableGetAllOptions = {},
  ) {
    const payload = { tableName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: T[] }>(
      this.version + ":table:getAll",
      payload,
    );
  }

  /**
   * Inserts a row into a table.
   * @returns Where `id` is the new row ID
   */
  async tableInsertOne(tableName: string, row: object) {
    const payload = { tableName, row };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ id: string }>(
      this.version + ":table:insertOne",
      payload,
    );
  }

  /**
   * Updates a table row (partial).
   */
  async tableUpdateOne(tableName: string, rowId: string, row: object) {
    const payload = { tableName, rowId, row };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":table:updateOne",
      payload,
    );
  }

  /**
   * Replaces a table row (full).
   */
  async tableReplaceOne(tableName: string, rowId: string, row: object) {
    const payload = { tableName, rowId, row };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":table:replaceOne",
      payload,
    );
  }

  /**
   * Deletes a table row.
   */
  async tableDeleteOne(tableName: string, rowId: string) {
    const payload = { tableName, rowId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":table:deleteOne",
      payload,
    );
  }

  /**
   * Deletes all table rows matching an optional filter.
   */
  async tableDeleteAll(tableName: string, options: TableQueryOptions = {}) {
    const payload = { tableName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":table:deleteAll",
      payload,
    );
  }

  /**
   * Subscribes to changes on a single table row.
   * @returns An unsubscribe function
   */
  async tableSubscribeOne<T extends Doc>(
    tableName: string,
    rowId: string,
    listener: SubscribeListener<T>,
  ) {
    const payload = { tableName, rowId };
    Object.assign(payload, this.context);

    return this.subscribe(
      ":table:subscribeOne",
      ":table:unsubscribe",
      payload,
      async () => {
        const { data } = await this.tableGetOne<T>(tableName, rowId);
        return data === null ? [] : [data];
      },
      listener,
    );
  }

  /**
   * Subscribes to changes on a table.
   * @returns An unsubscribe function
   */
  async tableSubscribeAll<T extends Doc>(
    tableName: string,
    options: TableQueryOptions = {},
    listener: SubscribeListener<T>,
  ) {
    const payload = { tableName };
    Object.assign(payload, options);
    Object.assign(payload, this.context);

    return this.subscribe(
      ":table:subscribeAll",
      ":table:unsubscribe",
      payload,
      async () => (await this.tableGetAll<T>(tableName, options)).data,
      listener,
    );
  }

  //
  // Permissions API (permissions, links, granted_permissions, groups)
  //

  /**
   * Lists permissions.
   *
   * @param query - If no options are set, all permissions are returned.
   * @returns All permissions matching query options.
   */
  async permissionsList(query: PermissionsQuery = {}) {
    const payload = { query };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: Permission[] }>(
      this.version + ":permissions:list",
      payload,
    );
  }

  /**
   * Creates a permission.
   */
  async permissionsCreate(
    permission: NewPermission,
    notification?: SharingNotification,
  ) {
    const payload = { permission, notification };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ id: string }>(
      this.version + ":permissions:create",
      payload,
    );
  }

  /**
   * Deletes a permission.
   *
   * @param permissionId - The ID of the permission to delete.
   */
  async permissionsDelete(permissionId: string) {
    const payload = { permissionId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":permissions:delete",
      payload,
    );
  }

  /**
   * Creates a permission link.
   */
  async linksCreate(
    permission: PermissionTemplate,
    description: string = "",
    limit: number = 1,
  ) {
    const payload = { permission, description, limit };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: BasicLink }>(
      this.version + ":links:create",
      payload,
    );
  }

  /**
   * Lists permission links.
   *
   * @param query - If no options are set, all links are returned.
   * @returns Where `data` is an array of links
   */
  async linksList(query: LinksQuery = {}) {
    const payload = { query };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: BasicLink[] }>(
      this.version + ":links:list",
      payload,
    );
  }

  /**
   * Subscribes to link changes
   *
   * @param query -
   * @param options -
   * @param listener - The callback function that receives link change events.
   * @returns An unsubscribe function
   */
  async linksSubscribe(
    query: LinksQuery = {},
    listener: SubscribeListener<BasicLink>,
  ) {
    const payload = { query };
    Object.assign(payload, this.context);
    return this.subscribe(
      ":links:subscribe",
      ":links:unsubscribe",
      payload,
      async () => (await this.linksList(query)).data,
      listener,
    );
  }

  /**
   * Deletes permission links.
   */
  async linksDelete(linkId: string) {
    return this.asyncEmit<BazaarMessage>(this.version + ":links:delete", {
      linkId,
    });
  }

  /**
   * Lists granted permissions
   *
   * @returns a list of granted permissions
   */
  async grantedPermissionsList(query: GrantedPermissionsQuery = {}) {
    const payload = { query };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: GrantedPermission[] }>(
      this.version + ":granted_permissions:list",
      payload,
    );
  }

  /**
   * Subscribes to granted permissions changes
   *
   * @param listener - The callback function that receives granted permissions change events.
   * @returns An unsubscribe function
   */
  async grantedPermissionsSubscribe(
    query: GrantedPermissionsQuery = {},
    listener: SubscribeListener<GrantedPermission>,
  ) {
    const payload = { query };
    Object.assign(payload, this.context);
    return this.subscribe(
      ":granted_permissions:subscribe",
      ":granted_permissions:unsubscribe",
      payload,
      async () => (await this.grantedPermissionsList(query)).data,
      listener,
    );
  }

  /**
   * Deletes a granted permission
   *
   * @param grantedPermissionId - The ID of the granted permission to delete
   */
  async grantedPermissionsDelete(grantedPermissionId: string) {
    const payload = { grantedPermissionId };
    return this.asyncEmit<BazaarMessage>(
      this.version + ":granted_permissions:delete",
      payload,
    );
  }

  /**
   * Get a group
   *
   * @param groupId - The ID of the group to get.
   */
  async groupsGet(groupId: string) {
    const payload = { groupId };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: PermissionGroup }>(
      this.version + ":groups:get",
      payload,
    );
  }

  /**
   * Lists groups.
   *
   * @returns All groups matching query.
   */
  async groupsList() {
    return this.asyncEmit<{ data: PermissionGroup[] }>(
      this.version + ":groups:list",
      this.context,
    );
  }

  /**
   * Creates a group.
   */
  async groupsCreate(group: NewPermissionGroup) {
    const payload = { group };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ id: string }>(
      this.version + ":groups:create",
      payload,
    );
  }

  /**
   * Add member to a group.
   *
   * @param groupId - The ID of the group
   * @param userId - The ID of the user
   */
  async groupsAddMember(groupId: string, userId: string) {
    const payload = { groupId, userId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":groups:addMember",
      payload,
    );
  }

  /**
   * Remove member from a group.
   *
   * @param groupId - The ID of the group
   * @param userId - The ID of the user
   *
   */
  async groupsRemoveMember(groupId: string, userId: string) {
    const payload = { groupId, userId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":groups:removeMember",
      payload,
    );
  }

  /**
   * Deletes a group.
   *
   * @param groupId - The ID of the group to delete.
   */
  async groupsDelete(groupId: string) {
    const payload = { groupId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":groups:delete",
      payload,
    );
  }

  //
  // Notifications API
  //

  /**
   * Creates a notification.
   */
  async notificationsCreate(notification: CreateNotification) {
    return this.asyncEmit<BazaarMessage>(
      this.version + ":notifications:create",
      notification,
    );
  }

  /**
   * Lists notifications.
   *
   * @param options - If no options are set, all non-hidden notifications are returned.
   * @returns Where `data` is an array of notifications
   */
  async notificationsList(
    options: {
      includeHidden?: boolean;
      senderId?: string;
      startTs?: Date;
      endTs?: Date;
    } = {},
  ) {
    return this.asyncEmit<{ data: Notification[] }>(
      this.version + ":notifications:list",
      options,
    );
  }

  /**
   * Subscribes to notification changes
   *
   * @param options -
   * @param listener - The callback function that receives notification change events.
   * @returns An unsubscribe function
   */
  async notificationsSubscribe(
    options: {
      includeHidden?: boolean;
      senderId?: string;
      startTs?: Date;
      endTs?: Date;
    } = {},
    listener: SubscribeListener<Notification>,
  ) {
    return this.subscribe(
      ":notifications:subscribe",
      ":notifications:unsubscribe",
      options,
      async () => (await this.notificationsList(options)).data,
      listener,
    );
  }

  /**
   * Hides notifications.
   */
  async notificationsHide(notificationId: string) {
    return this.asyncEmit<BazaarMessage>(this.version + ":notifications:hide", {
      notificationId,
    });
  }

  /**
   * Deletes notifications.
   */
  async notificationsDelete(notificationId: string) {
    return this.asyncEmit<BazaarMessage>(
      this.version + ":notifications:delete",
      {
        notificationId,
      },
    );
  }

  /** The server's VAPID public key, base64url */
  async pushKey() {
    return this.asyncEmit<{ data: string }>(this.version + ":push:key", {});
  }

  /** Sends this device's push subscription to Bazaar */
  async pushSubscribe(subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) {
    return this.asyncEmit<BazaarMessage>(
      this.version + ":push:subscribe",
      subscription,
    );
  }

  /** Whether the device with this endpoint gets the user's pushes */
  async pushSubscribed(endpoint: string) {
    return this.asyncEmit<{ data: boolean }>(
      this.version + ":push:subscribed",
      { endpoint },
    );
  }

  /** Stops pushes to this device */
  async pushUnsubscribe(endpoint: string) {
    return this.asyncEmit<BazaarMessage>(this.version + ":push:unsubscribe", {
      endpoint,
    });
  }

  //
  // Social API
  //

  /**
   * Gets the user info for a given ID or handle.
   * @param payload - The ID or handle of the user, defaults to logged in user's ID.
   */
  async usersGet(payload: { userId?: string; handle?: string } = {}) {
    return this.asyncEmit<{ data: User }>(this.version + ":users:get", payload);
  }

  /**
   * Lists contacts
   * @returns a list of contacts
   */
  async contactsList() {
    const payload = {};
    return this.asyncEmit<{ data: Contact[] }>(
      this.version + ":contacts:list",
      payload,
    );
  }

  /**
   * Subscribes to contacts changes
   *
   * @param listener - The callback function that receives contact change events.
   * @returns An unsubscribe function
   */
  async contactsSubscribe(listener: SubscribeListener<Contact>) {
    return this.subscribe(
      ":contacts:subscribe",
      ":contacts:unsubscribe",
      {},
      async () => (await this.contactsList()).data,
      listener,
    );
  }

  //
  // Organizations API
  //

  /**
   * Gets all orgs user is member/admin.
   */
  async organizationsList() {
    const payload = {};
    return this.asyncEmit<{ data: Org[] }>(
      this.version + ":organizations:list",
      payload,
    );
  }

  /**
   * Gets the org info for a given ID or handle.
   * @param payload - The ID or handle of the org, requires one of the two.
   */
  async organizationsGet(payload: { orgId?: string; handle?: string }) {
    return this.asyncEmit<{ data: OrgSummary }>(
      this.version + ":organizations:get",
      payload,
    );
  }

  /**
   * Lists teams
   * @returns a list of teams
   */
  async teamsList(payload: { type?: "user" | "org" }) {
    return this.asyncEmit<{ data: Team[] }>(
      this.version + ":teams:list",
      payload,
    );
  }

  //
  // Email API
  //

  /**
   * Send email message
   * @returns
   */
  async emailSendMessage(emailMessage: EmailMessage) {
    return this.asyncEmit<{ message: string }>(
      this.version + ":email:sendMessage",
      emailMessage,
    );
  }

  /**
   * Send email event
   * @returns
   */
  async emailSendCalendarInvite(calendarInvite: CalendarInvite) {
    return this.asyncEmit<{ message: string }>(
      this.version + ":email:sendCalendarInvite",
      calendarInvite,
    );
  }

  //
  // Market API
  //

  /**
   * Create new product
   * @returns the created product
   */
  async productsCreate(product: NewProduct, ownerId?: string) {
    const payload = ownerId == null ? { product } : { product, ownerId };
    return this.asyncEmit<{ data: Product }>(
      this.version + ":products:create",
      payload,
    );
  }

  /**
   * List products
   * @returns a list of products
   */
  async productsList(payload: { sellerId?: string; group?: string }) {
    return this.asyncEmit<{ data: Product[] }>(
      this.version + ":products:list",
      payload,
    );
  }

  /**
   * Update a product's name or description
   * @returns the updated product
   */
  async productsUpdate(productId: string, product: ProductUpdate) {
    const payload = { productId, product };
    return this.asyncEmit<{ data: Product }>(
      this.version + ":products:update",
      payload,
    );
  }

  /**
   * Delete product
   */
  async productsDelete(productId: string) {
    const payload = { productId };
    return this.asyncEmit<{ message: string }>(
      this.version + ":products:delete",
      payload,
    );
  }

  /**
   * Lists purchases
   * @returns a list of purchases
   */
  async purchasesList(payload: { type?: PurchaseType }) {
    return this.asyncEmit<{ data: Purchase[] }>(
      this.version + ":purchases:list",
      payload,
    );
  }

  /**
   * Lists purchases of your products
   * @returns a list of sales
   */
  async salesList(payload: { group?: string; sellerId?: string }) {
    return this.asyncEmit<{ data: Sale[] }>(
      this.version + ":sales:list",
      payload,
    );
  }

  /**
   * Gets whether you can sell: create products and get paid
   */
  async marketCanSell(payload: { sellerId?: string }) {
    return this.asyncEmit<{ data: boolean }>(
      this.version + ":market:canSell",
      payload,
    );
  }

  /**
   * Gets whether you can create products and receive payments
   * @deprecated Use {@link marketCanSell}.
   */
  async monetizationStatus(payload: { sellerId?: string }) {
    return this.asyncEmit<{ data: MonetizationStatus }>(
      this.version + ":monetization:status",
      payload,
    );
  }

  //
  // Modal
  //

  private onModalMessage?: (event: MessageEvent) => void;
  private onModalClose?: () => void;

  private detachModalListeners() {
    if (this.modalCloseTimer !== undefined) {
      window.clearInterval(this.modalCloseTimer);
      this.modalCloseTimer = undefined;
    }
    if (this.onModalMessage) {
      window.removeEventListener("message", this.onModalMessage);
      this.onModalMessage = undefined;
    }
  }

  private closeModal() {
    this.detachModalListeners();
    const win = this.modalWindow;
    this.modalWindow = null;
    if (win && !win.closed) {
      win.close();
    }
    const onClose = this.onModalClose;
    this.onModalClose = undefined;
    onClose?.();
  }

  /**
   * Opens management UI in a top-level popup on the Bazaar origin.
   *
   * Popup is the only mode. The iframe/`<dialog>` path is disabled and
   * cannot be selected; a `modal: true` option is ignored.
   *
   * The popup shares the dashboard's localStorage, so an existing
   * cloud.bzr.dev session is reused. Sign-in inside it is a normal
   * top-level AuthKit redirect, which AuthKit allows. An iframe on
   * another site would get partitioned storage and would be blocked
   * from framing AuthKit. The opened page posts the selected id string
   * to `window.opener`.
   */
  openPopup(
    path: string,
    onMessage: ((msg: string) => void) | undefined = undefined,
    onClose: (() => void) | undefined = undefined,
  ) {
    this.detachModalListeners();
    this.onModalClose = undefined;

    let url: string;
    let expectedOrigin: string;
    try {
      url = new URL(path, this.bazaarUri).href;
      expectedOrigin = new URL(this.bazaarUri).origin;
    } catch {
      return;
    }

    this.onModalClose = onClose;
    this.onModalMessage = (event) => {
      if (this.modalWindow == null || event.source !== this.modalWindow) return;
      if (event.origin !== expectedOrigin) return;
      if (
        event.data != null &&
        typeof event.data === "object" &&
        "command" in event.data
      ) {
        return;
      }
      if (onMessage && typeof onMessage === "function") {
        onMessage(event.data);
      }
      this.closeModal();
    };
    window.addEventListener("message", this.onModalMessage);

    const width = 720;
    const height = 840;
    const y = Math.max(0, window.outerHeight / 2 + window.screenY - height / 2);
    const x = Math.max(0, window.outerWidth / 2 + window.screenX - width / 2);
    const features = `popup=yes,width=${width},height=${height},left=${Math.round(x)},top=${Math.round(y)}`;

    const opened = window.open(url, this.modalWindowName, features);
    if (!opened) {
      this.detachModalListeners();
      this.onModalClose = undefined;
      console.error(
        "Bazaar could not open the management window. Allow pop-ups for this site.",
      );
      return;
    }
    this.modalWindow = opened;
    opened.focus();

    this.modalCloseTimer = window.setInterval(() => {
      if (this.modalWindow != null && this.modalWindow.closed) {
        this.closeModal();
      }
    }, 400);
  }

  /**
   * @deprecated Use {@link openPopup}. This opens a browser popup
   * (`window.open`); iframe and dialog modals are disabled.
   */
  openModal(
    path: string,
    onMessage: ((msg: string) => void) | undefined = undefined,
    onClose: (() => void) | undefined = undefined,
  ) {
    this.openPopup(path, onMessage, onClose);
  }

  // ---------------------------------------------------------------------------
  // Files API — @beta
  // ---------------------------------------------------------------------------

  /** @beta Get file metadata by ID (Socket.IO). */
  async filesGetMetadata(fileId: string) {
    const payload = { fileId };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: BazaarFile | null }>(
      this.version + ":files:getMetadata",
      payload,
    );
  }

  /** @beta Get a URL for a file (Socket.IO). */
  async filesGetUrl(fileId: string, options?: { expiresIn?: number }) {
    const payload = { fileId, ...options };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: string }>(
      this.version + ":files:getUrl",
      payload,
    );
  }

  /** @beta List files in a directory (Socket.IO). */
  async filesList(options: FileListOptions = {}) {
    const payload = { ...options };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: FileListResult }>(
      this.version + ":files:list",
      payload,
    );
  }

  /** @beta Replace a file's custom metadata (Socket.IO). */
  async filesUpdateMetadata(fileId: string, metadata: FileMetadata) {
    const payload = { fileId, metadata };
    Object.assign(payload, this.context);
    return this.asyncEmit<{ data: BazaarFile }>(
      this.version + ":files:updateMetadata",
      payload,
    );
  }

  /** @beta Delete a file (Socket.IO). */
  async filesDelete(fileId: string) {
    const payload = { fileId };
    Object.assign(payload, this.context);
    return this.asyncEmit<BazaarMessage>(
      this.version + ":files:delete",
      payload,
    );
  }

  /** @beta Subscribe to file changes in a path (Socket.IO). */
  async filesSubscribePath(
    options: FileListOptions = {},
    listener: SubscribeListener<BazaarFile>,
  ) {
    const payload = { ...options };
    Object.assign(payload, this.context);

    return this.subscribe(
      ":files:subscribePath",
      ":files:unsubscribe",
      payload,
      async () => (await this.filesList(options)).data.files,
      listener,
    );
  }

  /** @beta Upload a file (REST). */
  async filesUpload(
    file: File | Blob,
    options?: {
      filename?: string;
      path?: string;
      metadata?: FileMetadata;
      onProgress?: OnProgress;
    },
  ): Promise<{ data: BazaarFile }> {
    const formData = new FormData();
    const filename =
      options?.filename ?? (file instanceof File ? file.name : "upload");
    formData.append("file", file, filename);
    if (options?.path != null && options.path !== "")
      formData.append("path", options.path);
    if (options?.metadata != null)
      formData.append("metadata", JSON.stringify(options.metadata));
    if (this.context.ownerId != null && this.context.ownerId !== "")
      formData.append("ownerId", this.context.ownerId);

    const token = localStorage.getItem(tokenKeyName);

    if (options?.onProgress) {
      return xhrUpload<{ data: BazaarFile }>(
        "POST",
        `${this.dataUri()}/sdk-api/v1/files`,
        formData,
        token,
        options.onProgress,
      );
    }

    const resp = await fetch(`${this.dataUri()}/sdk-api/v1/files`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });

    if (!resp.ok) {
      throw await restError(resp, "Upload failed");
    }

    return resp.json() as Promise<{ data: BazaarFile }>;
  }

  /** @beta Replace a file's binary content (REST). */
  async filesReplace(
    fileId: string,
    file: File | Blob,
    options?: { onProgress?: OnProgress },
  ): Promise<{ data: BazaarFile }> {
    const formData = new FormData();
    const filename = file instanceof File ? file.name : "upload";
    formData.append("file", file, filename);
    if (this.context.ownerId != null && this.context.ownerId !== "")
      formData.append("ownerId", this.context.ownerId);

    const token = localStorage.getItem(tokenKeyName);
    const url = `${this.dataUri()}/sdk-api/v1/files/${encodeURIComponent(fileId)}`;

    if (options?.onProgress) {
      return xhrUpload<{ data: BazaarFile }>(
        "PUT",
        url,
        formData,
        token,
        options.onProgress,
      );
    }

    const resp = await fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });

    if (!resp.ok) {
      throw await restError(resp, "Replace failed");
    }

    return resp.json() as Promise<{ data: BazaarFile }>;
  }

  /** @beta Download a file's binary content (REST). */
  async filesDownload(
    fileId: string,
    options?: { onProgress?: OnProgress },
  ): Promise<Blob> {
    const token = localStorage.getItem(tokenKeyName);
    const params =
      this.context.ownerId != null && this.context.ownerId !== ""
        ? `?ownerId=${encodeURIComponent(this.context.ownerId)}`
        : "";
    const resp = await fetch(
      `${this.dataUri()}/sdk-api/v1/files/${encodeURIComponent(fileId)}${params}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    if (!resp.ok) {
      throw await restError(resp, "Download failed");
    }

    if (options?.onProgress && resp.body) {
      const contentLength = resp.headers.get("Content-Length");
      const total =
        contentLength !== null && contentLength !== ""
          ? parseInt(contentLength, 10)
          : undefined;
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        options.onProgress({ loaded, total });
      }

      const combined = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }

      const contentType = resp.headers.get("Content-Type") ?? "";
      return new Blob([combined], { type: contentType });
    }

    return resp.blob();
  }
}

/** XHR-based upload with progress tracking. */
function xhrUpload<T>(
  method: string,
  url: string,
  formData: FormData,
  token: string | null,
  onProgress: OnProgress,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    if (token !== null && token !== "")
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      onProgress({
        loaded: e.loaded,
        total: e.lengthComputable ? e.total : undefined,
      });
    };

    xhr.onload = () => {
      let body: { type?: number; message?: string } & Partial<T> = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        // Not JSON: handled below
      }
      if (xhr.status >= 200 && xhr.status < 300 && "data" in body) {
        resolve(body as T);
        return;
      }
      reject(
        new BazaarError(
          body.type ?? ErrorTypes.Unspecified,
          body.message ?? "Upload failed",
        ),
      );
    };

    xhr.onerror = () => {
      reject(new BazaarError(ErrorTypes.Unspecified, "Network error"));
    };

    xhr.send(formData);
  });
}

/** The error a failed REST call answered with */
async function restError(resp: Response, fallback: string) {
  const body = (await resp.json().catch(() => ({}))) as {
    type?: number;
    message?: string;
  };
  return new BazaarError(
    body.type ?? ErrorTypes.Unspecified,
    body.message ?? fallback,
  );
}
