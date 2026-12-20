---
title: Notifications
draft: true
---

:::caution[Alpha]
The notifications API may still change.
:::

Send short notifications to other users of your app, e.g. "Alex invited you to a list". Recipients see them in your app, on their Bazaar dashboard, and as push notifications on devices where they turned them on.

## Send a Notification

```js
await bzr.notifications.create({
  recipientId: "example-user-id",
  message: "Alex invited you to a list", // max 250 characters
  path: "/lists/42", // optional: what a click opens, on your app's origin
});
```

It alerts the recipient's devices unless you set `push: false`. Do that for anything that can wait until they next open your app:

```js
await bzr.notifications.create({
  recipientId: "example-user-id",
  message: "Alex liked your post",
  path: "/posts/7",
  push: false, // default true
});
```

| Example | `push` |
| --- | --- |
| A message, a reply, "It's your turn", "Alex shared a list with you" | `true` |
| A like, a new follower, "Alex accepted your invite" | `false` |

Recipients choose on their Bazaar dashboard which pushes they take, for all apps (Account) and for each app (its page under "Apps you use"): push on or off, and from whom: contacts, people in a team or org with them, everyone else using the app. They can also block a user: that user's notifications to them are dropped. Your app isn't told; `create` answers the same.

To reach someone, they must use your app or know the sender: a connected contact, or someone in a team or org with them. For anyone else nothing is created, and `create` still succeeds, so you can't tell. To invite them, share a [link](/docs/features/permissions/#sharing-links).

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
  recipientId: string;
  senderId: string;
  appId: string;
  message: string;
  ts: string; // ISO 8601
  hidden: boolean;
  path?: string;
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

Notifications are pushed to the devices where the user turned push on, except those sent with `push: false`: the phone's or computer's notifications show it even with your app closed. On Android, an installed PWA's notifications show under the app, like a native app's. On iOS (16.4+), only an app added to the home screen gets them.

Turn push on for this device from a click, since browsers only ask for permission then:

```js
if (bzr.notifications.push.supported()) {
  button.onclick = () => bzr.notifications.push.enable();
}
```

`enable()` asks the user to allow notifications, subscribes the device with your page's service worker and tells Bazaar. It throws when the browser can't get pushes, the page has no service worker or the user says no.

After login, show that button when `await bzr.notifications.push.enabled()` is `false`: this device doesn't get the user's pushes, or no longer does, e.g. after they ended its session on their dashboard or someone else used this browser.

`await bzr.notifications.push.disable()` stops pushes to this device. `bzr.logOut()` does it too, so the next user of the browser doesn't get them.

Your service worker shows each push. A push carries:

```ts
type PushPayload = {
  id: string; // the notification's ID
  appId: string;
  appName?: string;
  senderId: string;
  senderName?: string;
  message: string;
  path?: string;
  ts: string; // ISO 8601
};
```

A service worker that shows it and opens `path` on a click (`sw.js`, registered with `navigator.serviceWorker.register("/sw.js")`):

```js
self.addEventListener("push", (event) => {
  const n = event.data.json();
  event.waitUntil(
    (async () => {
      const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
      await self.registration.showNotification(n.senderName ?? n.appName ?? "New notification", {
        body: n.message,
        // One per chat, post, …: a newer one replaces it without a new alert
        tag: n.path ?? n.id,
        // No sound while the user is in the app, which shows it itself
        silent: windows.some((w) => w.focused),
        icon: "/icon-192.png",
        badge: "/badge-96.png", // Android status bar: white on transparent
        data: { path: n.path ?? "/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((c) => c.url.startsWith(self.location.origin));
      if (tab) {
        await tab.focus();
        // Refused for a tab this service worker doesn't control yet
        return tab.navigate(url).catch(() => clients.openWindow(url));
      }
      return clients.openWindow(url);
    })(),
  );
});
```

Show every push, also while your app is open: browsers may end a subscription whose pushes show nothing. Pushes have a rate limit per sender and app: 1000 recipients per hour and 5000 per day. Past it, notifications are still created, without their push.
