<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import ConnectedTools from "@/components/ConnectedTools.vue";
import NotificationSettings from "@/components/NotificationSettings.vue";
import ProfileLink from "@/components/ProfileLink.vue";
import PageHeader from "@/components/PageHeader.vue";
import { useStateStore } from "@/stores/state";
import { logoutUtil } from "@/utils";
import { extensions } from "@/extensions";
import { getHttpErrorMessage, http } from "@/http";
import { AlertType } from "@/types";
import { ref, watch } from "vue";
import { storeToRefs } from "pinia";

const store = useStateStore();
const { info } = storeToRefs(store);

const name = ref(info.value.name);
watch(
  () => info.value.name,
  (n) => (name.value = n),
);
const savingName = ref(false);

async function saveName() {
  savingName.value = true;
  const error = await store.updateMyName(name.value.trim());
  savingName.value = false;
  if (error != null) {
    store.addAlert(error);
  } else {
    store.addAlert("Name saved", AlertType.SUCCESS);
  }
}

const loggingOut = ref(false);

/** Ends every dashboard login, this one included */
async function logoutEverywhere() {
  loggingOut.value = true;
  try {
    await http.post("/users/logout-everywhere");
    logoutUtil();
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
    loggingOut.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl pt-8 sm:pt-10">
    <PageHeader title="Account" />
    <div class="flex flex-col gap-4">
      <BaseCard title="Profile" heading-level="h2">
        <template #actions>
          <ProfileLink :handle="info.handle" class="btn btn-ghost btn-xs"
            >Public Profile</ProfileLink
          >
        </template>
        <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <form @submit.prevent="saveName">
            <label for="name" class="label">Name</label>
            <div class="flex gap-2">
              <input
                id="name"
                type="text"
                class="input"
                v-model="name"
                required
              />
              <button
                v-if="name.trim() !== info.name"
                class="btn btn-primary"
                :disabled="savingName || name.trim() === ''"
              >
                Save
              </button>
            </div>
          </form>
          <div>
            <label for="handle" class="label">Handle</label>
            <input
              id="handle"
              type="text"
              class="input read-only:opacity-70"
              readonly
              :value="info.handle"
            />
          </div>
          <div class="sm:col-span-2">
            <label for="email" class="label">Email</label>
            <input
              id="email"
              type="text"
              class="input read-only:opacity-70"
              readonly
              :value="info.email"
            />
            <div class="pt-1 text-xs opacity-60">
              Visible only to connected contacts
            </div>
          </div>
          <!-- Both columns, unless a deployment adds a field after it -->
          <div class="sm:col-span-2 sm:[&:has(+*)]:col-span-1">
            <label for="user-id" class="label">User ID</label>
            <input
              id="user-id"
              type="text"
              class="input font-mono text-sm read-only:opacity-70"
              readonly
              :value="info.id"
            />
          </div>
          <component
            :is="extensions.accountFields"
            v-if="extensions"
            :info="info"
          />
        </div>
      </BaseCard>

      <component
        :is="card"
        v-for="(card, i) in extensions?.accountCards ?? []"
        :key="i"
      />

      <NotificationSettings />

      <ConnectedTools />

      <BaseCard title="Logins" heading-level="h2">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm opacity-80">
            Log out on every device, this one included, and end every connected
            tool.
          </p>
          <button
            class="btn btn-sm"
            :disabled="loggingOut"
            @click="logoutEverywhere"
          >
            Log out everywhere
          </button>
        </div>
      </BaseCard>
    </div>
  </div>
</template>

<style scoped></style>
