# frontend

The Bazaar dashboard: Vue 3, Vite, Pinia. Styled with Tailwind CSS and [DaisyUI](https://daisyui.com/).

## IDE

[VS Code](https://code.visualstudio.com/) + [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (disable Vetur). It gives the editor types for `.vue` imports; on the command line `vue-tsc` replaces `tsc`.

## Commands

Run from the repo root, after `pnpm install`:

```sh
pnpm --filter @bzr/bazaar-frontend run dev        # dev server with hot reload
pnpm --filter @bzr/bazaar-frontend run build      # type-check and build
pnpm --filter @bzr/bazaar-frontend run lint       # ESLint
pnpm --filter @bzr/bazaar-frontend run test       # Vitest
```

Vite config: see the [Vite configuration reference](https://vite.dev/config/).
