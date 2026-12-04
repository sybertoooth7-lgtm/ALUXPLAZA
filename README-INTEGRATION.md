# Frontend and language integration

The frontend already includes Playwright tests, an English/Swahili translation dictionary, a language context/provider, and an accessible language selector. This guide records their actual integration points; it is not an install-the-dependencies checklist.

## Current status

- Playwright is a frontend dev dependency. Configuration is in `frontend/playwright.config.ts`; smoke tests are in `frontend/e2e/`.
- `frontend/src/i18n/translations.ts` contains starter English and Swahili strings.
- `frontend/src/i18n/LanguageProvider.tsx` persists the language choice in local storage. It is mounted by `frontend/src/main.tsx`.
- `frontend/src/components/LanguageSwitcher.tsx` is rendered in the client header (`frontend/src/components/ClientLayout.tsx`).
- The selector and dictionary provide infrastructure, but most screen copy is not yet translated. Add keys to both language maps and use `useLanguage()` in the relevant screens. Have Swahili copy reviewed before production use.

## Run frontend checks

From `frontend/` (Node 24.x):

```bash
npm ci
npm run lint
npm run build
npm run test:e2e
```

The production build requires `VITE_API_BASE_URL`; for example:

```bash
VITE_API_BASE_URL=http://127.0.0.1:3001 npm run build
```

Playwright starts the Vite development server itself. Set `PLAYWRIGHT_BASE_URL` to override its default address, and `VITE_API_BASE_URL` if the API is not at `http://127.0.0.1:3001`. Tests that cover missing client sessions intercept the identity request; they do not prove backend auth or PostgreSQL behavior. Run backend tests separately for those layers.

## Extending translations

1. Add the same translation key to both `en` and `sw` in `frontend/src/i18n/translations.ts`.
2. Call `useLanguage()` from a component rendered under `LanguageProvider` and replace user-facing hard-coded text with `t('key')`.
3. Keep labels and accessible names localized along with visible copy.
4. Add or update tests for the changed interaction and run lint, build, and the relevant Playwright tests.

Do not replace `frontend/src/main.tsx` wholesale when changing provider composition: it also initializes Sentry and registers the service worker.
