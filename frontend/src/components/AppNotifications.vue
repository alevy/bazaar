<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { ref } from "vue";

type Settings = {
  push: boolean;
  fromContacts: boolean;
  fromTeams: boolean;
  fromOthers: boolean;
  pushDevices?: number;
};
type From = "fromContacts" | "fromTeams" | "fromOthers";

/** Without appId: the settings for all apps, and the blocked users */
const props = defineProps<{ appId?: string }>();
const store = useStateStore();
const settings = ref<Settings | null>(null);
const blocked = ref<{ id: string; name?: string; handle?: string }[]>([]);
const saving = ref(false);

const path = () =>
  props.appId != null
    ? `/notifications/settings/${props.appId}`
    : "/notifications/settings";

const from: { key: From; label: string }[] = [
  { key: "fromContacts", label: "Contacts" },
  { key: "fromTeams", label: "People in your teams and orgs" },
  {
    key: "fromOthers",
    label: props.appId != null ? "Anyone else using this app" : "Anyone else",
  },
];

async function load() {
  try {
    settings.value = (await http.get(path())).data;
    if (props.appId == null) {
      blocked.value = (await http.get("/notifications/blocked")).data;
    }
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();

async function save(change: Partial<Settings>) {
  if (!settings.value) return;
  saving.value = true;
  try {
    await http.put(path(), change);
    settings.value = { ...settings.value, ...change };
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = false;
}

async function unblock(id: string) {
  try {
    await http.delete(`/notifications/blocked/${id}`);
    blocked.value = blocked.value.filter((u) => u.id !== id);
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}

const checked = (e: Event) => (e.target as HTMLInputElement).checked;
const id = (key: string) => `notify-${key}${props.appId != null ? "" : "-all"}`;
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <div v-if="settings" class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <label :for="id('push')" class="min-w-0 cursor-pointer">
          <span class="block text-sm font-medium">{{
            appId ? "Push" : "Push, all apps"
          }}</span>
          <span
            v-if="settings.pushDevices != null"
            class="block text-xs opacity-60"
            >On your phone or computer,
            {{
              settings.pushDevices === 1
                ? "1 device"
                : `${settings.pushDevices} devices`
            }}</span
          >
          <span v-else class="block text-xs opacity-60"
            >Each app also has its own, on its page</span
          >
        </label>
        <input
          :id="id('push')"
          type="checkbox"
          class="toggle toggle-primary"
          :checked="settings.push"
          :disabled="saving"
          @change="save({ push: checked($event) })"
        />
      </div>
      <fieldset v-if="settings.push" class="flex flex-col gap-2">
        <legend class="pb-1 text-xs opacity-60">Pushes from</legend>
        <div
          v-for="f in from"
          :key="f.key"
          class="flex items-center justify-between gap-3"
        >
          <label :for="id(f.key)" class="min-w-0 cursor-pointer text-sm">{{
            f.label
          }}</label>
          <input
            :id="id(f.key)"
            type="checkbox"
            class="toggle toggle-primary toggle-sm"
            :checked="settings[f.key]"
            :disabled="saving"
            @change="save({ [f.key]: checked($event) })"
          />
        </div>
      </fieldset>
      <details v-if="!appId">
        <summary class="cursor-pointer pb-1 text-sm font-medium">
          Blocked ({{ blocked.length }})
        </summary>
        <p v-if="blocked.length === 0" class="text-xs opacity-60">
          Nobody. Block someone from a notification of theirs: you get none of
          their notifications.
        </p>
        <ul v-else class="rows">
          <li
            v-for="u in blocked"
            :key="u.id"
            class="flex items-center justify-between gap-3 py-1.5 text-sm"
          >
            <span class="min-w-0 truncate"
              >{{ u.name || u.handle || u.id }}
              <span v-if="u.handle" class="opacity-60"
                >@{{ u.handle }}</span
              ></span
            >
            <button class="btn btn-ghost btn-xs" @click="unblock(u.id)">
              Unblock
            </button>
          </li>
        </ul>
      </details>
    </div>
  </BaseCard>
</template>
