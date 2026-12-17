import { API } from "./api/raw.js";
import { Connection } from "./api/connection.js";
import { CollectionAPI } from "./api/collection.js";
import { CollectionsAPI } from "./api/collections.js";
import { TableAPI } from "./api/table.js";
import { TablesAPI } from "./api/tables.js";
import { PermissionsAPI } from "./api/permissions.js";
import { SocialAPI } from "./api/social.js";
import { Auth } from "./auth/index.js";
import { apiUriKeyName, bazaarUri } from "./constants/index.js";
import type {
  AnyDoc,
  BazaarOptions,
  CollectionOptions,
  ContextOptions,
  Doc,
  LoginType,
} from "./types/index.js";
import { NotificationsAPI } from "./api/notifications.js";
import { OrganizationsAPI } from "./api/organizations.js";
import { BazaarContext } from "./api/context.js";
import { EmailAPI } from "./api/email.js";
import { MarketAPI, MonetizationAPI } from "./api/market.js";
import { FilesAPI } from "./api/files.js";

/**
 * Types of errors that can return from the API
 */
export {
  ErrorTypes,
  BazaarError,
  isUserDoesNotExistError,
  isNoAppUserError,
  isNoPermissionError,
  arrayMirrorSubscribeListener,
  objectMirrorSubscribeListener,
  noSharingNotification,
} from "./utils/index.js";
export { CollectionAPI } from "./api/collection.js";
export { CollectionsAPI } from "./api/collections.js";
export { TableAPI } from "./api/table.js";
export { TablesAPI } from "./api/tables.js";
export { PermissionsAPI } from "./api/permissions.js";
export { SocialAPI } from "./api/social.js";
export { BazaarContext } from "./api/context.js";
export { NotificationsAPI, PushAPI } from "./api/notifications.js";
export { OrganizationsAPI } from "./api/organizations.js";
export { MarketAPI, MonetizationAPI } from "./api/market.js";
export { FilesAPI } from "./api/files.js";

/**
 * Enums
 */
export {
  OrderByType,
  PermissionType,
  LoginType,
  SendNotification,
  GranteeType,
  EntityType,
  PurchaseType,
  ProductRepeatInterval,
} from "./types/index.js";

export type {
  User,
  Contact,
  Team,
  Org,
  OrgSummary,
  AnyPermission,
  UserPermission,
  GroupPermission,
  OrgPermission,
  TeamPermission,
  Permission,
  NewPermission,
  PermissionTemplate,
  GrantedPermission,
  PermissionGroup,
  NewPermissionGroup,
  SharingNotification,
  Notification,
  CreateNotification,
  PushPayload,
  FilterObject,
  FilterComparison,
  OrderBy,
  BazaarMessage,
  Link,
  Doc,
  AnyDoc,
  DeepPartial,
  SubscribeListener,
  BazaarOptions,
  APIOptions,
  CollectionOptions,
  ContextOptions,
  PermissionsQuery,
  LinksQuery,
  GrantedPermissionsQuery,
  CalendarInvite,
  EmailMessage,
  Product,
  NewProduct,
  PurchaseCommon,
  SubscriptionPurchase,
  SinglePurchase,
  Purchase,
  ProductUpdate,
  Sale,
  MonetizationStatus,
  ColumnType,
  ColumnDef,
  ColumnChanges,
  TableGetAllOptions,
  TableQueryOptions,
  BazaarFile,
  FileMetadata,
  FileListResult,
  FileListOptions,
  TransferProgress,
  OnProgress,
} from "./types/index.js";

/**
 * The primary class of the Bazaar JS SDK to help you more easily build web apps with Bazaar.
 */
export class BazaarApp {
  /**
   * Auth handles authentication and login
   */

  private auth: Auth;

  /**
   * The connection to the user's server, and to other servers contexts are on
   */
  private connection: Connection;
  private otherConnections = new Map<string, Connection>();

  /**
   * A wrapper of the low level Data API
   */
  private api: API;

  /**
   * Access to the collections API
   */
  collections: CollectionsAPI;

  /**
   * Access to the permissions API
   */
  permissions: PermissionsAPI;

  /**
   * Access to the notifications API
   * @alpha
   */
  notifications: NotificationsAPI;

  /**
   * Access to the social API
   */
  social: SocialAPI;

  /**
   * Access to the organizations API
   */
  orgs: OrganizationsAPI;

  /**
   * Access to the email API
   * @alpha
   */
  private email: EmailAPI;

  /**
   * Access to the tables DDL API
   * @alpha
   */
  private tables: TablesAPI;

  /**
   * Access to the market API: products, purchases, sales
   * @beta
   */
  market: MarketAPI;

  /** @deprecated Renamed to {@link market}; `market.canSell()` replaces `status()`. */
  monetization: MonetizationAPI;

  /**
   * Access to the files/blob storage API
   * @beta
   */
  files: FilesAPI;

  // URI of this Bazaar instance (used to complete links URLs)
  private bazaarUri: string = bazaarUri;
  private appId: string;

  constructor(options: BazaarOptions) {
    this.appId = options.appId;
    if (options.bazaarUri !== undefined) {
      this.bazaarUri = options.bazaarUri;
    }

    // Initialize API and make a connection to the Data API if logged in
    this.connection = new Connection(
      () => localStorage.getItem(apiUriKeyName),
      async () => {
        await options.onApiConnect?.(this);
      },
      async (message: string) => {
        if (options.onApiConnectError) {
          await options.onApiConnectError(this, message);
          return;
        }
        console.error("API connection error:", message);
      },
    );
    this.api = new API({ bazaarUri: this.bazaarUri }, this.connection);
    this.connection.connect();

    // Initialize authentication (auto-login or auto-complete-login if possible)
    this.auth = new Auth(
      {
        appId: this.appId,
        bazaarUri: this.bazaarUri,
        loginRedirectUri: options.loginRedirectUri,
      },
      async () => {
        this.connection.connect();
        await options.onLogin?.(this);
      },
      async (message: string) => {
        if (options.onLoginError) {
          await options.onLoginError(this, message);
          return;
        }
        console.error("Login error:", message);
      },
    );

    this.collections = new CollectionsAPI(this.api);
    this.permissions = new PermissionsAPI(this.api, this.bazaarUri);
    this.notifications = new NotificationsAPI(this.api);
    // The next user of this browser doesn't get this one's pushes
    const { push } = this.notifications;
    this.auth.onLogOut = () =>
      push.supported() && globalThis.Notification.permission === "granted"
        ? push.disable()
        : undefined;
    this.social = new SocialAPI(this.api);
    this.orgs = new OrganizationsAPI(this.api);
    this.email = new EmailAPI(this.api);
    this.tables = new TablesAPI(this.api);
    this.market = new MarketAPI(this.api, this.appId);
    this.monetization = new MonetizationAPI(this.api, this.appId);
    this.files = new FilesAPI(this.api);
  }

  /**
   * Sets a callback function an app can run when it connects or re-connects to the API.
   */
  onApiConnect(f: (bzr: BazaarApp) => Promise<void>) {
    this.connection.onConnect = async () => {
      await f(this);
    };
  }

  /**
   * Sets a callback function an app can run when the server refuses the user.
   *
   * e.g. Invalid access token. Network and server failures don't count: the
   * connection keeps trying, and restores subscriptions once it's back.
   */
  onApiConnectError(f: (bzr: BazaarApp, message: string) => Promise<void>) {
    this.connection.onConnectError = async (message: string) => {
      await f(this, message);
    };
  }

  //
  // Login methods
  //

  /**
   * Sets a callback function an app can run a login error occurs.
   *
   * e.g. Authorization code is invalid
   */
  onLoginError(f: (bzr: BazaarApp, message: string) => Promise<void>) {
    this.auth.onLoginError = async (message: string) => {
      await f(this, message);
    };
  }

  /**
   * Sets a callback function an app can run when a user has successfully logged in.
   *
   * e.g. Set state, redirect, etc.
   */
  onLogin(f: (bzr: BazaarApp) => Promise<void>) {
    this.auth.onLogin = async () => {
      this.connection.connect();
      await f(this);
    };
  }

  /**
   * Opens a pop-up window to perform OAuth login.
   * Will fallback to redirect login if pop-up fails to open, if `options.type` is not `popup` (meaning an app has explicitly opted out of falling back to redirect login)
   *
   * Settles when the login finished or the user closed the pop-up: check {@link isLoggedIn}.
   */
  async login(options?: { type?: LoginType }): Promise<void> {
    return this.auth.login(options);
  }

  /**
   * Checks if the user is logged in.
   * i.e. if an access token is in local storage.
   */
  isLoggedIn(): boolean {
    return this.auth.isLoggedIn();
  }

  /**
   * Logs out a user.
   * Deletes the access token from local storage, stops push notifications to
   * this device if they're on, and reloads the page.
   */
  logOut(): void {
    return this.auth.logOut();
  }

  /**
   * Gets a collection interface (API access to the specified collection)
   * @param collectionName - The name of the collection to create the interface for.
   * @param collectionOptions - An optional object for specifying an onCreate hook. The onCreate hook sets up a collection when it is created (e.g., to set up permissions)
   */
  collection<T extends Doc = AnyDoc>(
    collectionName: string,
    collectionOptions?: CollectionOptions,
  ): CollectionAPI<T> {
    return new CollectionAPI<T>(this.api, collectionName, collectionOptions);
  }

  /**
   * Gets a table interface (API access to the specified table)
   * @param tableName - The name of the table.
   * @alpha
   */
  private table<T extends Doc>(tableName: string): TableAPI<T> {
    return new TableAPI<T>(this.api, tableName);
  }

  /**
   * Gets a context: the same APIs on another owner's database. It shares its
   * server's connection, so contexts are cheap.
   */
  async createContext(options: ContextOptions) {
    const ctx = await this.api.createContext(options);
    const uri = ctx.uri ?? this.api.dataUri();
    const context = new BazaarContext(
      { bazaarUri: uri, context: options },
      this.connectionTo(uri),
      async () => {
        const moved = await this.api.createContext(options);
        return this.connectionTo(moved.uri ?? this.api.dataUri());
      },
    );
    // The owner's data is on another server: that server sets the context up
    if (ctx.uri != null && uri !== this.api.dataUri()) {
      try {
        await context.setUp(options);
      } catch (e) {
        await context.close();
        throw e;
      }
    }
    return context;
  }

  private connectionTo(uri: string): Connection {
    if (uri === this.api.dataUri()) return this.connection;
    let connection = this.otherConnections.get(uri);
    if (connection === undefined) {
      connection = new Connection(
        () => uri,
        async () => {},
        // Whether the user may be here is for their own server to say
        async (message: string) => {
          console.error(`Connection to ${uri} refused:`, message);
        },
        () => this.otherConnections.delete(uri),
      );
      connection.connect();
      this.otherConnections.set(uri, connection);
    }
    return connection;
  }

  /**
   * Context of the app's own DB, owned by the app's team (ID = app ID).
   */
  async appContext() {
    return this.createContext({ ownerId: this.appId });
  }
}
