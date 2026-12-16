---
title: Notifications
draft: true
---

:::caution[Alpha]
The notifications API may still change.
:::

Send short notifications to other users of your app, e.g. "Alex invited you to a list". Recipients also see them on their Bazaar dashboard, and get them as push notifications on devices where they turned them on.

## Send a Notification

```js
import { SendNotification } from "@bzr/bazaar";

await bzr.notifications.create({
  recipientId: "example-user-id",
  message: "Alex invited you to a list", // max 250 characters
  sendMessage: SendNotification.INVITE_ONLY,
  url: "/lists/42", // optional: the path a click on its push opens
});
```

`sendMessage` sets when the recipient also gets an email:

- `SendNotification.NEVER` (default)
- `SendNotification.ALWAYS`
- `SendNotification.INVITE_ONLY`: only if the recipient doesn't use your app yet

Emails only go to people related to the sender: their connected contacts, members of a team or org they belong to, and users of your app. Others can still get the notification, without the email.

Emails have a rate limit per user and app: 100 recipients per hour and 300 per day. Past it, the notification is still created, without its email.

Recipients decide where your notifications reach them: on their dashboard, by email, by push. Each is on until they turn it off on their Bazaar dashboard, for your app (its page under "Apps you use") or for all apps (Account). Your app isn't told; a notification to someone who turned everything off is still created and listed in your app.

Recipients also decide whose notifications they take: from anyone, or only from people they know (connected contacts and people in a team or org with them). By default it's anyone in apps they use and only people they know in apps they don't. A notification from someone they don't take isn't created, pushed or emailed, and `create` still succeeds, so you can't tell.

Sharing data can create a notification for you, see [notify target user](/docs/features/permissions/#notify-target-user).

## List Notifications

List the logged-in user's notifications in this app:

```js
const notifications = await bzr.notifications.list();
```

All options are optional:

```js
await bzr.notifications.list({
  includeHidden: true, // default false
  senderId: "example-user-id",
  startTs: new Date("2026-01-01"),
  endTs: new Date(),
});
```

A notification looks as follows:

```ts
type Notification = {
  id: string;
  senderId: string;
  message: string;
  ts: string; // ISO 8601
  hidden: boolean;
  url?: string;
};
```

## Subscribe to Notifications

```js
const unsubscribe = await bzr.notifications.subscribe(
  {},
  {
    onInitial: (n) => {},
    onAdd: (n) => {},
    onChange: (oldN, newN) => {},
  },
);
```

The first argument takes the same options as `list`. See the [subscribe listener](/docs/features/collections/#subscribe-listener).

## Hide and Delete Notifications

```js
await bzr.notifications.hide(notification.id);
await bzr.notifications.delete(notification.id);
```

## Push Notifications

Every notification a user gets in your app is also pushed to their devices where they turned push on: the phone's or computer's notifications show it even with your app closed. On Android, an installed PWA's notifications show under the app, like a native app's. On iOS (16.4+), only an app added to the home screen gets them.

Turn push on for this device from a click, since browsers only ask for permission then:

```js
if (bzr.notifications.push.supported()) {
  button.onclick = () => bzr.notifications.push.enable();
}
```

`enable()` asks the user to allow notifications, subscribes the device with your page's service worker and tells Bazaar. It throws when the browser can't get pushes or the user says no. Also: `await bzr.notifications.push.enabled()` (this device gets pushes), and `await bzr.notifications.push.disable()`, which you call on logout so the next user of the device doesn't get them.

Your service worker shows each push. A push carries:

```ts
type PushPayload = {
  id: string; // the notification's ID
  appId: string;
  appName?: string;
  senderId: string;
  senderName?: string;
  message: string;
  url?: string;
  ts: string; // ISO 8601
};
```

A service worker that shows it and opens `url` on a click (`sw.js`, registered with `navigator.serviceWorker.register("/sw.js")`):

```js
self.addEventListener("push", (event) => {
  const n = event.data.json();
  event.waitUntil(
    self.registration.showNotification(n.senderName ?? n.appName ?? "New notification", {
      body: n.message,
      tag: n.id,
      icon: "/icon-192.png",
      badge: "/badge-96.png", // Android status bar: white on transparent
      data: { url: n.url ?? "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((c) => c.url.startsWith(self.location.origin));
      if (tab) {
        await tab.focus();
        return tab.navigate(url);
      }
      return clients.openWindow(url);
    })(),
  );
});
```

Show every push: browsers penalize pushes that show nothing. Pushes have a rate limit per sender and app: 1000 recipients per hour and 5000 per day. Past it, notifications are still created, without their push.
