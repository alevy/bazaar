<script setup lang="ts">
import BaseCard from "./BaseCard.vue";
import { useStateStore } from "@/stores/state";
import { AlertType } from "@/types";
import { storeToRefs } from "pinia";
import TrashIconSVG from "@/components/TrashIconSVG.vue";
import AvatarInitials from "@/components/AvatarInitials.vue";
import { externalAppUrl } from "@/utils";

const store = useStateStore();

const { notifications } = storeToRefs(store);

void (async () => {
  const notificationsError = await store.fetchNotifications();
  if (notificationsError != null) {
    store.addAlert(notificationsError);
  }
})();

async function hideNotification(notificationId: string): Promise<void> {
  const error = await store.hideNotification(notificationId);
  if (error != null) {
    store.addAlert(error);
  } else {
    store.addAlert(`Notification hidden!`, AlertType.SUCCESS);
  }
}

async function muteApp(appId: string, appName?: string): Promise<void> {
  const error = await store.muteApp(appId);
  if (error != null) {
    store.addAlert(error);
  } else {
    // Apps they use have their own page; the others are listed in Account
    const where = store.appAuthorizations.some((a) => a.appId === appId)
      ? "on its app page"
      : "in Account";
    store.addAlert(
      `Muted ${appName ?? "the app"}. Undo it ${where}.`,
      AlertType.SUCCESS,
    );
  }
}
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <ul v-if="notifications.length > 0" class="rows -mx-1">
      <li
        v-for="notification in notifications"
        :key="notification.id"
        class="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-1 px-1 py-3 first:pt-1 last:pb-0 sm:grid-cols-[auto_1fr_auto]"
      >
        <AvatarInitials
          :name="notification.senderName || notification.senderId"
          size="sm"
        />
        <div class="min-w-0 text-sm">
          <p>
            <span class="font-medium">{{
              notification.senderName || notification.senderId
            }}</span>
            {{ " " }}
            <span class="opacity-75">{{ notification.message }}</span>
          </p>
          <p class="pt-0.5 text-xs opacity-50">
            {{ notification.appName || notification.appId }}
          </p>
        </div>
        <div
          class="col-start-2 -ml-2 flex items-center gap-1 sm:col-start-3 sm:ml-0"
        >
          <a
            v-if="externalAppUrl(notification.appUrl)"
            class="btn btn-ghost btn-xs"
            :href="externalAppUrl(notification.appUrl) ?? undefined"
            target="_blank"
            >Open App</a
          >
          <button
            class="btn btn-ghost btn-xs"
            @click="muteApp(notification.appId, notification.appName)"
          >
            Mute app
          </button>
          <button
            class="btn btn-ghost btn-xs btn-square opacity-60 hover:text-error hover:opacity-100"
            @click="hideNotification(notification.id)"
          >
            <span class="sr-only">Hide Notification</span>
            <TrashIconSVG size="14" />
          </button>
        </div>
      </li>
    </ul>
    <p v-else class="text-sm opacity-60">Nothing new is going on.</p>
  </BaseCard>
</template>

<style scoped></style>
