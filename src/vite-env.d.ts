/// <reference types="vite/client" />

declare module "*.zip?url" {
  const url: string;
  export default url;
}

declare module "*.woff2?url" {
  const url: string;
  export default url;
}

interface ImportMetaEnv {
  /** "1" w buildzie statycznym (GitHub Pages); patrz `src/config/env.ts`. */
  readonly VITE_STATIC_PAGES?: string;
  readonly VITE_OSRM_URL?: string;
  readonly VITE_OSRM_PROFILE?: string;
  readonly VITE_OSRM_BUS_URL?: string;
  readonly VITE_WALKING_OSRM_URL?: string;
  readonly VITE_NOMINATIM_URL?: string;
  readonly VITE_OVERPASS_URL?: string;
  readonly VITE_ROUTE_OVERRIDES_URL?: string;
  readonly VITE_APP_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
