/// <reference types="vite/client" />

/**
 * Typed `import.meta.env`. Every variable here must also appear in .env.example.
 * Declared as `string` (not optional) because a missing one is a broken build,
 * not a runtime branch — validate at startup, fail loudly.
 */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
  readonly VITE_APP_ENV: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
