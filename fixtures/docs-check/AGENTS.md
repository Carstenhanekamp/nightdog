# Rules

```
app/          the pages
lib/          orders and helpers
docs/         documentation
docs/guides/  how to do it
worker/       runs at night
api/          planned, not built yet
dist-site/    made by the build
```

Never edit `lib/legacy.ts`. Put a new page in `app/<name>/page.tsx` or `app/blog/page.tsx`, a secret in `.env.local`, and see `@scope/package`, `/api/orders`, `src/**/*.ts` and `next.config.mjs`.
