<script setup lang="ts">
import { computed, ref } from "vue";
import BaseCard from "./BaseCard.vue";
import { useStateStore } from "@/stores/state";
import { AlertType, type Notification } from "@/types";
import TrashIconSVG from "@/components/TrashIconSVG.vue";
import AvatarInitials from "@/components/AvatarInitials.vue";
import { externalAppUrl } from "@/utils";
import { getHttpErrorMessage, http } from "@/http";

const store = useStateStore();

void (async () => {
  const notificationsError = await store.fetchNotifications();
  if (notificationsError != null) {
    store.addAlert(notificationsError);
  }
})();

/** One group per app, newest first, and so are the notifications in it */
const groups = computed(() => {
  const newestFirst = [...store.notifications].sort(
    (a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime(),
  );
  const byApp = new Map<string, [Notification, ...Notification[]]>();
  for (const n of newestFirst) {
    const group = byApp.get(n.appId);
    if (group) group.push(n);
    else byApp.set(n.appId, [n]);
  }
  return [...byApp.values()];
});

/** Apps whose notifications are all shown */
const open = ref(new Set<string>());
function toggle(appId: string) {
  if (!open.value.delete(appId)) open.value.add(appId);
}

const sender = (n: Notification) => n.senderName || n.senderId;
const appName = (n: Notification) => n.appName || n.appId;

/** Where the notification leads: its path in the app, else the app */
function link(n: Notification): string | undefined {
  const url = externalAppUrl(n.appUrl);
  if (url == null) return undefined;
  return n.path != null ? new URL(n.path, url).href : url;
}

async function hideNotification(notificationId: string): Promise<void> {
  const error = await store.hideNotification(notificationId);
  if (error != null) {
    store.addAlert(error);
  } else {
    store.addAlert(`Notification hidden!`, AlertType.SUCCESS);
  }
}

/** Not yourself: your own notifications, e.g. from your other devices */
const blockable = (n: Notification) => n.senderId !== store.info.id;

async function block(n: Notification): Promise<void> {
  try {
    await http.put(`/notifications/blocked/${n.senderId}`);
    store.addAlert(
      `${sender(n)} blocked: you get none of their notifications. Unblock under Account.`,
      AlertType.SUCCESS,
    );
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}

async function hideAll(newest: Notification): Promise<void> {
  const error = await store.hideAppNotifications(newest);
  if (error != null) {
    store.addAlert(error);
  } else {
    store.addAlert(
      `Notifications from ${appName(newest)} hidden!`,
      AlertType.SUCCESS,
    );
  }
}
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <ul v-if="groups.length > 0" class="rows -mx-1">
      <li
        v-for="group in groups"
        :key="group[0].appId"
        class="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-1 px-1 py-3 first:pt-1 last:pb-0 sm:grid-cols-[auto_1fr_auto]"
      >
        <AvatarInitials :name="sender(group[0])" size="sm" />
        <div class="min-w-0 text-sm">
          <p class="break-words">
            <span class="font-medium">{{ sender(group[0]) }}</span>
            {{ " " }}
            <span class="opacity-75">{{ group[0].message }}</span>
          </p>
          <p class="pt-0.5 text-xs opacity-50">
            {{ appName(group[0])
            }}<template v-if="group.length > 1"
              >: {{ group.length }} new</template
            >
          </p>
        </div>
        <div
          class="col-start-2 -ml-2 flex items-center gap-1 sm:col-start-3 sm:ml-0"
        >
          <button
            v-if="group.length > 1"
            class="btn btn-ghost btn-xs"
            :aria-expanded="open.has(group[0].appId)"
            @click="toggle(group[0].appId)"
          >
            {{ open.has(group[0].appId) ? "Show latest" : "Show all" }}
          </button>
          <a
            v-if="link(group[0])"
            class="btn btn-ghost btn-xs"
            :href="link(group[0])"
            target="_blank"
            >Open App</a
          >
          <button
            v-if="blockable(group[0])"
            class="btn btn-ghost btn-xs"
            :aria-label="`Block ${sender(group[0])}`"
            @click="block(group[0])"
          >
            Block
          </button>
          <button
            class="btn btn-ghost btn-xs btn-square opacity-60 hover:text-error hover:opacity-100"
            @click="
              group.length > 1
                ? hideAll(group[0])
                : hideNotification(group[0].id)
            "
          >
            <span class="sr-only">{{
              group.length > 1
                ? `Hide all from ${appName(group[0])}`
                : "Hide Notification"
            }}</span>
            <TrashIconSVG size="14" />
          </button>
        </div>
        <ul
          v-if="group.length > 1 && open.has(group[0].appId)"
          class="col-start-2 max-h-80 overflow-y-auto sm:col-end-4"
        >
          <li
            v-for="n in group.slice(1)"
            :key="n.id"
            class="flex items-start justify-between gap-2 py-1.5 text-sm"
          >
            <p class="min-w-0 break-words">
              <span class="font-medium">{{ sender(n) }}</span>
              {{ " " }}
              <a
                v-if="link(n)"
                class="opacity-75 hover:underline"
                :href="link(n)"
                target="_blank"
                >{{ n.message }}</a
              >
              <span v-else class="opacity-75">{{ n.message }}</span>
            </p>
            <button
              v-if="blockable(n) && n.senderId !== group[0].senderId"
              class="btn btn-ghost btn-xs"
              :aria-label="`Block ${sender(n)}`"
              @click="block(n)"
            >
              Block
            </button>
            <button
              class="btn btn-ghost btn-xs btn-square opacity-60 hover:text-error hover:opacity-100"
              @click="hideNotification(n.id)"
            >
              <span class="sr-only">Hide Notification</span>
              <TrashIconSVG size="14" />
            </button>
          </li>
        </ul>
      </li>
    </ul>
    <p v-else class="text-sm opacity-60">Nothing new is going on.</p>
  </BaseCard>
</template>

<style scoped></style>
