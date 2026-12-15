# Licensing

Bazaar is Fair Source. Read it, run it, change it, build products on it. The one thing you can't do is offer Bazaar itself as a competing service. Each release becomes Apache 2.0 two years after it ships.

| Part                                     | Licence                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| Server, dashboard, mock, CLI, website, docs | [FSL-1.1-ALv2](LICENSE): any use except a competing service; Apache 2.0 two years after each release |
| SDK (`@bzr/bazaar`), types (`@bzr/bazaar-types`) | [Apache 2.0](sdk/LICENSE): ship them in your app                 |
| Claude plugin (`claude-plugin/`) | [Apache 2.0](claude-plugin/LICENSE). Its bundled mock and dashboard (`claude-plugin/mcp/dist/mock.js`, `frontend/`) stay FSL-1.1-ALv2, their logos all rights reserved |
| Logos (`brand/`)                         | All rights reserved ([brand/LICENSE](brand/LICENSE)); name and logos: [TRADEMARKS.md](TRADEMARKS.md) |

The licence text decides; this page explains it.

## Can I self-host Bazaar?

Yes: for your own apps, your company or your clients.

## Can I sell an app built on Bazaar?

Yes. Your product is your app, not Bazaar, so that's never a competing use.

## Can I change it?

Yes, and you don't have to publish your changes. We'd welcome them back.

## Can I run Bazaar for a client?

Yes. Hosting and support for someone who uses Bazaar under these terms is allowed.

## What isn't allowed?

Offering Bazaar, or something with substantially the same functionality, to others as a commercial backend service. That includes a fork under another name.

## When does a version become open source?

Two years after its release, automatically, under Apache 2.0. Nobody has to do anything.

## Why not MIT or AGPL?

MIT would let anyone host our own work against us from day one. AGPL keeps away the companies we want building on Bazaar. FSL protects the project for two years, so the people building Bazaar can keep building it, then each release becomes fully open.

## What is Fair Source?

Software you can read, use and change, with limits that end after a set time. See [fair.io](https://fair.io).

## Patents

Both licences include a patent licence: we (and under Apache 2.0 every contributor) license the patents the code needs to everyone using it under the licence. It ends for anyone who sues claiming the code infringes a patent.
