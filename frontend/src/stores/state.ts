import type { ComputedRef, Ref } from "vue";
import {
  type MyUser,
  type App,
  type Contact,
  type ConnectionRequest,
  type Notification,
  type Database,
  type Session,
  type AppAuthorization,
  type Alert,
  AlertType,
  type UserApp,
  type Team,
  type Org,
  type TeamInfo,
  type OrgTeams,
  type OtherUser,
} from "@/types";

import { ref, computed } from "vue";
import { defineStore } from "pinia";
import axios from "axios";
import { getHttpErrorMessage, http, setApiUrl } from "@/http";
import { setLogoutUrl, setToken } from "@/utils/token";
import { extensions } from "@/extensions";

export const useStateStore = defineStore("state", () => {
  const authenticated = ref(false);
  const info: Ref<MyUser> = ref({
    id: "",
    handle: "",
    name: "",
    email: "",
    createdAt: "",
    dbStorageUsedBytes: 0,
    dbStorageLimitBytes: null,
    blobStorageUsedBytes: 0,
    blobStorageLimitBytes: null,
    appDbStorageUsedBytes: 0,
    appDbStorageLimitBytes: null,
    appBlobStorageUsedBytes: 0,
    appBlobStorageLimitBytes: null,
  });
  const contacts: Ref<Contact[]> = ref([]);
  const orgs: Ref<Org[]> = ref([]);
  const teams: Ref<Team[]> = ref([]);
  const userInfo: Ref<{ [key: string]: OtherUser }> = ref({});
  const connectionRequests: Ref<ConnectionRequest[]> = ref([]);
  const notifications: Ref<Notification[]> = ref([]);
  const apps: Ref<App[]> = ref([]);
  const databases: Ref<Database[]> = ref([]);
  const sessions: Ref<Session[]> = ref([]);
  const appAuthorizations: Ref<AppAuthorization[]> = ref([]);
  const alerts: Ref<Alert[]> = ref([]);

  const app = computed(() => {
    return (appId: string) => apps.value.find((app) => app.id === appId);
  });

  const userApps: ComputedRef<UserApp[]> = computed(() => {
    const mapAppAuthorizations = appAuthorizations.value.reduce(
      (acc, auth) => {
        acc[auth.appId] = auth;
        return acc;
      },
      {} as Record<string, AppAuthorization>,
    );

    const mapDatabases = databases.value.reduce(
      (acc, db) => {
        acc[db.appId] = db;
        return acc;
      },
      {} as Record<string, Database>,
    );

    const mapSessions = sessions.value.reduce(
      (acc, session) => {
        acc[session.appId] ??= [];
        acc[session.appId].push(session);
        return acc;
      },
      {} as Record<string, Session[]>,
    );

    const uniqueAppIds = new Set([
      ...Object.keys(mapAppAuthorizations),
      ...Object.keys(mapDatabases),
      ...Object.keys(mapSessions),
    ]);

    const apps = Array.from(uniqueAppIds).map((appId) => {
      let name = appId;
      let url = "";
      let iconUrl: string | undefined;
      let deleted = false;
      let error = "";
      const auth = mapAppAuthorizations[appId];
      if (auth !== undefined) {
        name = auth.appName || name;
        url = auth.appUrl || url;
        iconUrl = auth.appIconUrl;
        deleted = auth.appDeleted || deleted;
        error = auth.error || error;
      }
      const db = mapDatabases[appId];
      if (db !== undefined) {
        name = db.appName || name;
        url = (db.appUrl ?? "") || url;
        iconUrl = (db.appIconUrl ?? "") || iconUrl;
        deleted = db.appDeleted || deleted;
        error = db.error || error;
      }
      if (!url) {
        url =
          mapSessions[appId]?.find((session) => (session.appUrl ?? "") !== "")
            ?.appUrl ?? "";
      }
      return {
        id: appId,
        name: name,
        url: url,
        iconUrl,
        lastUsedAt: auth?.lastUsedAt,
        deleted: deleted,
        error: error,
        authorization: auth,
        database: db,
        sessions: mapSessions[appId],
      };
    });
    // Most recently used first, then by name
    return apps.sort(
      (a, b) =>
        (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "") ||
        a.name.localeCompare(b.name),
    );
  });

  const teamInfo: ComputedRef<TeamInfo> = computed(() => {
    const i: TeamInfo = {};
    i[info.value.id] = {
      name: info.value.name,
      handle: info.value.handle,
      isUser: true,
      teams: teams.value.filter((t) => t.ownerId === info.value.id),
    };
    for (const org of orgs.value) {
      i[org.id] = {
        name: org.name,
        handle: org.handle,
        isUser: false,
        teams: teams.value.filter((t) => t.ownerId === org.id),
      };
    }
    return i;
  });

  const orgTeams: ComputedRef<OrgTeams> = computed(() => {
    const o: OrgTeams = {};
    for (const org of orgs.value) {
      o[org.id] = teams.value.filter((t) => t.ownerId === org.id);
    }
    return o;
  });

  /**
   * `apiUrl`: the API to talk to, `logoutUrl`: where logging out goes, when
   * the login answer names them
   */
  function login(
    token: string,
    apiUrl?: string,
    logoutUrl?: string,
  ): void | string {
    try {
      setToken(token);
      if (apiUrl !== undefined) setApiUrl(apiUrl);
      if (logoutUrl !== undefined) setLogoutUrl(logoutUrl);

      // Add auth to all requests
      http.defaults.headers.common["Authorization"] = `Bearer ${token}`;

      authenticated.value = true;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchMyInfo(): Promise<void | string> {
    try {
      const response = await http.get("/users");
      info.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function updateMyName(name: string): Promise<void | string> {
    try {
      await http.put("/users", { name });
      info.value.name = name;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchUserInfo(userId: string): Promise<void | string> {
    try {
      if (userInfo.value[userId] === undefined) {
        const response = await http.get(`/users/${userId}`);
        userInfo.value[userId] = response.data;
      }
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchOrgUsersInfo(org: Org): Promise<void> {
    for (const admin of org.admins ?? []) {
      await fetchUserInfo(admin);
    }
    if (org.primaryTeam != null) {
      await fetchTeamUsersInfo(org.primaryTeam);
    }
  }

  async function fetchTeamUsersInfo(team: Team): Promise<void> {
    // Migrated teams can omit these arrays. Iterating a missing list rejects
    // the load and, in the detail card, a later `.length` read blanks the UI.
    for (const admin of team.admins ?? []) {
      await fetchUserInfo(admin);
    }
    for (const member of team.members ?? []) {
      await fetchUserInfo(member);
    }
    for (const invite of team.invites ?? []) {
      await fetchUserInfo(invite);
    }
    for (const request of team.requests ?? []) {
      await fetchUserInfo(request);
    }
  }

  async function fetchContacts(): Promise<void | string> {
    try {
      const response = await http.get("/contacts");
      contacts.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchOrgs(): Promise<void | string> {
    try {
      const response = await http.get("/organizations");
      orgs.value = response.data;
      for (const org of orgs.value) {
        void fetchOrgUsersInfo(org);
      }
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchTeams(): Promise<void | string> {
    try {
      const response = await http.get("/teams");
      teams.value = response.data;
      for (const team of teams.value) {
        void fetchTeamUsersInfo(team);
      }
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchConnectionRequests(): Promise<void | string> {
    try {
      const response = await http.get("/connection_requests");
      connectionRequests.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchNotifications(): Promise<void | string> {
    try {
      const response = await http.get("/notifications");
      notifications.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchDatabases(): Promise<void | string> {
    try {
      const response = await http.get("/databases");
      databases.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchAppAuthorizations(): Promise<void | string> {
    try {
      const response = await http.get("/app_authorizations");
      appAuthorizations.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchSessions(): Promise<void | string> {
    try {
      const response = await http.get("/sessions");
      sessions.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchApps(): Promise<void | string> {
    try {
      const response = await http.get("/apps");
      console.log("fetchApps response", response);
      apps.value = response.data;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function fetchApp(appId: string): Promise<void | string> {
    try {
      const response = await http.get(`/apps/${appId}`);
      console.log("fetchApp response", response);
      apps.value.push(response.data);
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  function addApp(app: App): void {
    apps.value.push(app);
  }

  function addAlert(message: string, type: AlertType = AlertType.ERROR): void {
    // Everything is refused for a while, and the account page says so
    if (
      type === AlertType.ERROR &&
      extensions?.accountBusy(info.value) === true
    ) {
      return;
    }
    alerts.value.push({ type, message });
  }

  function removeAlert(index: number): void {
    alerts.value.splice(index, 1);
  }

  function removeAllAlerts(): void {
    alerts.value = [];
  }

  async function updateApp({
    appId,
    name,
    url,
    redirectUris,
    feePercent,
  }: {
    appId: string;
    name: string;
    url: string;
    redirectUris: string[];
    feePercent: number;
  }): Promise<void | string> {
    try {
      await http.put(`/apps/${appId}`, { name, url, redirectUris, feePercent });
      const index = apps.value.findIndex((app) => app.id === appId);
      apps.value[index].name = name;
      apps.value[index].redirectUris = redirectUris;
      apps.value[index].url = url;
      apps.value[index].feePercent = feePercent;
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  /** Move an app to an org you administer, or to yourself without `orgId` */
  async function transferApp(
    appId: string,
    orgId?: string,
  ): Promise<void | string> {
    try {
      const response = await http.post(`/apps/${appId}/transfer`, { orgId });
      const index = apps.value.findIndex((app) => app.id === appId);
      apps.value[index] = response.data;
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function deleteApp(appId: string): Promise<void | string> {
    try {
      const response = await http.delete(`/apps/${appId}`);
      console.log("deleteApp response", response);
      const index = apps.value.findIndex((app) => app.id === appId);
      apps.value.splice(index, 1);
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  /** The DB as a SQLite file: your own, or with `orgId` one of that org's */
  async function downloadDatabase(
    name: string,
    orgId?: string,
  ): Promise<{ data?: Blob; error?: string }> {
    const path =
      orgId == null
        ? `/databases/${name}`
        : `/organizations/${orgId}/databases/${name}`;
    try {
      const response = await http.get<Blob>(path, { responseType: "blob" });
      return { data: response.data };
    } catch (e) {
      // A refusal arrives as a Blob too
      if (axios.isAxiosError(e) && e.response?.data instanceof Blob) {
        e.response.data = await e.response.data
          .text()
          .then(JSON.parse)
          .catch(() => null);
      }
      return { error: getHttpErrorMessage(e) };
    }
  }

  async function deleteDatabase(name: string): Promise<void | string> {
    try {
      await http.delete(`/databases/${name}`);
      databases.value = databases.value.filter(
        (database) => database.name !== name,
      );
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function revokeAppAuthorization(
    authorizationId: string,
  ): Promise<void | string> {
    try {
      await http.delete(`/app_authorizations/${authorizationId}`);
      appAuthorizations.value = appAuthorizations.value.filter(
        (authorization) => authorization.id !== authorizationId,
      );
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function revokeSession(sessionId: string): Promise<void | string> {
    try {
      await http.delete(`/sessions/${sessionId}`);
      sessions.value = sessions.value.filter(
        (session) => session.id !== sessionId,
      );
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  async function hideNotification(
    notificationId: string,
  ): Promise<void | string> {
    try {
      await http.put(`/notifications/${notificationId}`);
      notifications.value = notifications.value.filter(
        (notification) => notification.id !== notificationId,
      );
      return;
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  /** Take no more notifications from an app; its own go from the list */
  async function muteApp(appId: string): Promise<void | string> {
    try {
      await http.put(`/notifications/settings/${appId}`, {
        dashboard: false,
        email: false,
        push: false,
      });
      notifications.value = notifications.value.filter(
        (notification) => notification.appId !== appId,
      );
    } catch (e) {
      return getHttpErrorMessage(e);
    }
  }

  return {
    // state
    authenticated,
    info,
    contacts,
    orgs,
    teams,
    orgTeams,
    teamInfo,
    userInfo,
    connectionRequests,
    notifications,
    apps,
    databases,
    sessions,
    appAuthorizations,
    alerts,
    // getters
    app,
    userApps,
    // actions
    login,
    fetchMyInfo,
    updateMyName,
    fetchContacts,
    fetchOrgs,
    fetchTeams,
    fetchUserInfo,
    fetchOrgUsersInfo,
    fetchConnectionRequests,
    fetchNotifications,
    muteApp,
    fetchDatabases,
    fetchSessions,
    fetchAppAuthorizations,
    fetchApps,
    fetchApp,
    addApp,
    addAlert,
    removeAlert,
    removeAllAlerts,
    updateApp,
    deleteApp,
    transferApp,
    downloadDatabase,
    deleteDatabase,
    revokeAppAuthorization,
    revokeSession,
    hideNotification,
  };
});
