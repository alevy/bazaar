<script setup lang="ts">
import { useStateStore } from "@/stores/state";
import { AlertType, type UserApp } from "@/types";
import { computed, type ComputedRef } from "vue";
import { useRoute, useRouter } from "vue-router";
import LoadingIndicator from "@/components/LoadingIndicator.vue";
import BaseCard from "@/components/BaseCard.vue";
import TrashIconSVG from "@/components/TrashIconSVG.vue";
import {
  bytesToString,
  externalAppUrl,
  formatDate,
  hostOf,
  saveFile,
} from "@/utils";
import PageHeader from "@/components/PageHeader.vue";
import AvatarInitials from "@/components/AvatarInitials.vue";
import AppNotifications from "@/components/AppNotifications.vue";

const store = useStateStore();
const route = useRoute();
const router = useRouter();

const appId = Array.isArray(route.params.appId)
  ? route.params.appId[0]
  : route.params.appId;

const app: ComputedRef<undefined | UserApp> = computed(() =>
  store.userApps.find((app) => app.id === appId),
);

const openAppUrl = computed(() => externalAppUrl(app.value?.url));

void (async () => {
  if (app.value) return;

  const databasesError = await store.fetchDatabases();
  if (databasesError != null) {
    store.addAlert(databasesError);
  }

  const authorizationError = await store.fetchAppAuthorizations();
  if (authorizationError != null) {
    store.addAlert(authorizationError);
  }

  const sessionsError = await store.fetchSessions();
  if (sessionsError != null) {
    store.addAlert(sessionsError);
  }
})();

async function exportDatabase(name: string) {
  const ret = await store.downloadDatabase(name);
  if (ret.data != null) saveFile(ret.data, `${name}.db`);
  else store.addAlert(ret.error ?? "Export failed");
}

async function deleteDatabase(name: string, appName: string) {
  if (
    window.confirm(`You sure you want to delete the database for ${appName}?`)
  ) {
    const error = await store.deleteDatabase(name);
    if (error != null) {
      store.addAlert(error);
    } else {
      store.addAlert(`${appName} database deleted!`, AlertType.SUCCESS);
      void router.push({ name: "home" });
    }
  }
}

async function revokeConsent(authorizationId: string, appName: string) {
  if (
    window.confirm(`You sure you want to revoke ${appName}'s authorization?`)
  ) {
    const error = await store.revokeAppAuthorization(authorizationId);
    if (error != null) {
      store.addAlert(error);
    } else {
      store.addAlert(`${appName} sessions revoked!`, AlertType.SUCCESS);
    }
  }
}

async function deleteSession(sessionId: string) {
  const error = await store.revokeSession(sessionId);
  if (error != null) {
    store.addAlert(error);
  } else {
    store.addAlert(`Session deleted!`, AlertType.SUCCESS);
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl pt-8 sm:pt-10">
    <LoadingIndicator v-if="!app" />
    <template v-else>
      <PageHeader
        :title="app.name"
        :back="{ to: { name: 'home' }, label: 'Dashboard' }"
      >
        <template #meta>
          <p v-if="app.url" class="pt-1 text-sm opacity-60">
            {{ hostOf(app.url) }}
          </p>
        </template>
        <a
          v-if="openAppUrl"
          :href="openAppUrl"
          class="btn btn-sm btn-primary"
          target="_blank"
          rel="noopener noreferrer"
          >Open App</a
        >
        <button
          v-else
          type="button"
          class="btn btn-sm"
          disabled
          title="This app has no URL"
        >
          Open App
        </button>
      </PageHeader>

      <div class="flex flex-col gap-4">
        <BaseCard title="Your data" heading-level="h2">
          <div
            v-if="app.database"
            class="flex flex-wrap items-end justify-between gap-3"
          >
            <div>
              <div class="text-sm opacity-60">Data Used</div>
              <div class="text-2xl font-semibold tabular-nums">
                {{ bytesToString(app.database!.bytes) }}
              </div>
            </div>
            <div class="flex gap-2">
              <button
                class="btn btn-sm"
                @click="exportDatabase(app.database!.name)"
              >
                Export
              </button>
              <button
                class="btn btn-sm btn-outline btn-error"
                @click="deleteDatabase(app.database!.name, app.name)"
              >
                Delete Data
              </button>
            </div>
          </div>
          <p v-else class="text-sm opacity-60">No data</p>
        </BaseCard>

        <AppNotifications :app-id="app.id" />

        <BaseCard title="Sessions" heading-level="h2">
          <template v-if="app.sessions && app.sessions.length > 0">
            <p class="-mt-2 text-sm opacity-60">
              You have previously authorized this app to use your Bazaar
              account.
            </p>
            <ul class="rows">
              <li
                v-for="(session, index) of app.sessions"
                :key="index"
                class="flex items-center justify-between gap-3 py-2.5"
              >
                <div class="min-w-0">
                  <div class="text-sm">
                    Signed in {{ formatDate(session.created, true) }}
                  </div>
                  <div class="font-mono text-xs opacity-50">
                    {{ session.userIp }}
                  </div>
                </div>
                <button
                  class="btn btn-ghost btn-xs btn-square opacity-60 hover:text-error hover:opacity-100"
                  @click="deleteSession(session.id)"
                >
                  <span class="sr-only">Delete Session</span>
                  <TrashIconSVG size="14" />
                </button>
              </li>
            </ul>
          </template>
          <p v-else class="text-sm opacity-60">No active sessions.</p>
        </BaseCard>

        <div class="card border-error/30 bg-base-300">
          <div
            class="card-body flex-row flex-wrap items-center justify-between gap-3 p-5 sm:p-6"
          >
            <div class="flex min-w-0 items-center gap-3">
              <AvatarInitials :name="app.name" size="sm" />
              <div>
                <h2 class="font-semibold">Access</h2>
                <p class="text-sm opacity-60">
                  <template v-if="app.authorization"
                    >This app can sign you in with Bazaar.</template
                  >
                  <template v-else>Unauthorized</template>
                </p>
              </div>
            </div>
            <button
              v-if="app.authorization"
              class="btn btn-sm btn-outline btn-error"
              @click="revokeConsent(app.authorization!.id, app.name)"
            >
              Revoke Authorization
            </button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped></style>
