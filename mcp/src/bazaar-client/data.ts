import { io, type Socket } from "socket.io-client";
import { BazaarToolError, fromBazaarErrorType } from "../errors.ts";
import type {
  Doc,
  Filter,
  GrantedPermission,
  GranteeType,
  Group,
  Link,
  Permission,
  PermissionType,
} from "./types.ts";

const CONNECT_TIMEOUT_MS = 15_000;
const EMIT_TIMEOUT_MS = 15_000;
const LINK_PATH = "/l/";

/** The part of a socket.io Socket that DataClient uses (lets tests stub it). */
export type DataSocket = Pick<Socket, "emit" | "timeout" | "close">;

type Ack = { error?: { type?: number; message?: string } } & Record<
  string,
  any
>;

/** connect_error messages the server sends for a refused token (see sdk Connection). */
const AUTH_ERROR =
  /unauthorized|expired|no token|user does not exist|jwt|invalid token/i;

export class DataClient {
  private contexts = new Map<string, Promise<void>>();

  private socket: DataSocket;
  private dataUri: string;
  private timeoutMs: number;

  constructor(
    socket: DataSocket,
    dataUri: string = "",
    timeoutMs: number = EMIT_TIMEOUT_MS,
  ) {
    this.socket = socket;
    this.dataUri = dataUri;
    this.timeoutMs = timeoutMs;
  }

  static connect(session: {
    token: string;
    dataUri: string;
  }): Promise<DataClient> {
    const dataUri = session.dataUri.replace(/\/+$/, "");
    return new Promise((resolve, reject) => {
      const socket = io(dataUri, {
        auth: { token: session.token },
        reconnection: false,
      });
      let done = false;
      const fail = (e: BazaarToolError) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.close();
        reject(e);
      };
      const timer = setTimeout(
        () =>
          fail(
            new BazaarToolError("network", "timed out connecting to Bazaar"),
          ),
        CONNECT_TIMEOUT_MS,
      );
      socket.on("connect", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(new DataClient(socket, dataUri));
      });
      socket.on("connect_error", (err: Error) => {
        // Never include err.message verbatim beyond classification: it can't hold the token, but keep it terse.
        fail(
          AUTH_ERROR.test(err.message)
            ? new BazaarToolError("expired")
            : new BazaarToolError("network"),
        );
      });
    });
  }

  close(): void {
    this.socket.close();
  }

  private emit<T extends Ack = Ack>(
    event: string,
    payload: Record<string, unknown>,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      this.socket
        .timeout(this.timeoutMs)
        .emit(event, payload, (timedOut: unknown, resp: T) => {
          if (timedOut)
            return reject(
              new BazaarToolError("network", "Bazaar did not answer in time"),
            );
          if (resp?.error) {
            const { type, message } = resp.error;
            return reject(
              new BazaarToolError(
                fromBazaarErrorType(typeof type === "number" ? type : -1),
                message,
              ),
            );
          }
          resolve(resp);
        });
    });
  }

  /** Emit with the owner context established first (once per owner per connection). */
  private async call<T extends Ack = Ack>(
    event: string,
    payload: Record<string, unknown>,
    ownerId?: string,
  ): Promise<T> {
    if (ownerId) {
      let ctx = this.contexts.get(ownerId);
      if (!ctx) {
        ctx = this.emit("v1:createContext", { ownerId }).then(() => undefined);
        this.contexts.set(ownerId, ctx);
        ctx.catch(() => this.contexts.delete(ownerId));
      }
      await ctx;
      payload = { ...payload, ownerId };
    }
    return this.emit<T>(event, payload);
  }

  async collectionsList(ownerId?: string): Promise<string[]> {
    return (await this.call("v1:collections:list", {}, ownerId)).data ?? [];
  }

  async collectionsCreate(c: string, ownerId?: string): Promise<void> {
    await this.call("v1:collections:create", { collectionName: c }, ownerId);
  }

  /** Drops the collection and its permissions. */
  async collectionsDrop(c: string, ownerId?: string): Promise<void> {
    await this.call("v1:collections:drop", { collectionName: c }, ownerId);
  }

  async getAll(
    c: string,
    o: {
      filter?: Filter;
      startOffset?: number;
      endOffset?: number;
      orderBy?: Record<string, "asc" | "desc">;
      ownerId?: string;
    } = {},
  ): Promise<Doc[]> {
    const { ownerId, ...rest } = o;
    const payload: Record<string, unknown> = { collectionName: c };
    for (const [k, v] of Object.entries(rest))
      if (v !== undefined) payload[k] = v;
    return (
      (await this.call("v1:collection:getAll", payload, ownerId)).data ?? []
    );
  }

  async getOne(c: string, id: string, ownerId?: string): Promise<Doc | null> {
    return (
      (
        await this.call(
          "v1:collection:getOne",
          { collectionName: c, docId: id },
          ownerId,
        )
      ).data ?? null
    );
  }

  async insertOne(c: string, doc: Doc, ownerId?: string): Promise<string> {
    return (
      await this.call(
        "v1:collection:insertOne",
        { collectionName: c, doc },
        ownerId,
      )
    ).id;
  }

  async updateOne(
    c: string,
    id: string,
    patch: Partial<Doc>,
    ownerId?: string,
  ): Promise<void> {
    await this.call(
      "v1:collection:updateOne",
      { collectionName: c, docId: id, doc: patch },
      ownerId,
    );
  }

  async deleteOne(c: string, id: string, ownerId?: string): Promise<void> {
    await this.call(
      "v1:collection:deleteOne",
      { collectionName: c, docId: id },
      ownerId,
    );
  }

  /** Deletes every doc in the collection matching `filter` (all docs when omitted). */
  async deleteAll(c: string, filter?: Filter, ownerId?: string): Promise<void> {
    const payload: Record<string, unknown> = { collectionName: c };
    if (filter !== undefined) payload.filter = filter;
    await this.call("v1:collection:deleteAll", payload, ownerId);
  }

  async permissionsList(
    o: { collectionName?: string } = {},
    ownerId?: string,
  ): Promise<Permission[]> {
    const query = o.collectionName ? { collectionName: o.collectionName } : {};
    return (
      (await this.call("v1:permissions:list", { query }, ownerId)).data ?? []
    );
  }

  async permissionsCreate(
    p: {
      collectionName: string;
      granteeType: GranteeType;
      granteeId?: string;
      types: PermissionType[];
      filter?: Filter;
    },
    notify?: { message?: string },
  ): Promise<Permission> {
    const permission: Record<string, unknown> = {
      collectionName: p.collectionName,
      granteeType: p.granteeType,
      types: p.types,
    };
    if (p.granteeId !== undefined) permission.granteeId = p.granteeId;
    if (p.filter !== undefined) permission.filter = p.filter;
    const payload: Record<string, unknown> = { permission };
    if (notify) {
      payload.notification = {
        createNotification: true,
        sendMessage: "always",
        ...(notify.message ? { message: notify.message } : {}),
      };
    }
    const { id } = await this.call("v1:permissions:create", payload);
    return { id, ...permission } as Permission;
  }

  async permissionsDelete(id: string): Promise<void> {
    await this.call("v1:permissions:delete", { permissionId: id });
  }

  private toLink(l: Omit<Link, "url">): Link {
    return { ...l, url: this.dataUri + LINK_PATH + l.id };
  }

  async linksList(ownerId?: string): Promise<Link[]> {
    return ((await this.call("v1:links:list", {}, ownerId)).data ?? []).map(
      (l: Omit<Link, "url">) => this.toLink(l),
    );
  }

  async linksCreate(
    t: { collectionName: string; types: PermissionType[]; filter?: Filter },
    description?: string,
    limit?: number,
  ): Promise<Link> {
    const payload: Record<string, unknown> = { permission: t };
    if (description !== undefined) payload.description = description;
    if (limit !== undefined) payload.limit = limit;
    return this.toLink((await this.call("v1:links:create", payload)).data);
  }

  async linksDelete(id: string): Promise<void> {
    await this.call("v1:links:delete", { linkId: id });
  }

  async grantedList(): Promise<GrantedPermission[]> {
    return (await this.call("v1:granted_permissions:list", {})).data ?? [];
  }

  async groupsList(): Promise<Group[]> {
    return (await this.call("v1:groups:list", {})).data ?? [];
  }

  async groupsCreate(name: string, members?: string[]): Promise<Group> {
    const group: Record<string, unknown> = { label: name };
    if (members?.length) group.members = members;
    const { id } = await this.call("v1:groups:create", { group });
    return { id, label: name, members: members ?? [] };
  }

  async groupsAddMember(id: string, userId: string): Promise<void> {
    await this.call("v1:groups:addMember", { groupId: id, userId });
  }

  async groupsRemoveMember(id: string, userId: string): Promise<void> {
    await this.call("v1:groups:removeMember", { groupId: id, userId });
  }
}
