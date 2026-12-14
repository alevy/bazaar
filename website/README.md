# website

Marketing site, blog and docs for Bazaar: [Astro](https://docs.astro.build) + [Starlight](https://starlight.astro.build).

- Pages: `src/pages/`. Docs: `src/content/docs/docs/`. Easter eggs: `src/egg/`.
- Favicons, icons and the social image come from `brand/assets/` (`publicDir` in `astro.config.mjs`).
- `/api` is the SDK reference: `pnpm --filter @bzr/bazaar run docs` first, and the build copies it into `dist/api`.

## Commands

Run from `website/`, after `pnpm install` at the repo root:

| Command        | Action                                 |
| :------------- | :------------------------------------- |
| `pnpm dev`     | Dev server at `localhost:4321`         |
| `pnpm build`   | `astro check`, then build to `./dist/` |
| `pnpm preview` | Serve the build locally                |
