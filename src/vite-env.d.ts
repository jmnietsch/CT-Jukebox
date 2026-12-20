/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_KEY: string;
    readonly VITE_APP_NAME: string;
    readonly VITE_LANGUAGE?: string;
    readonly VITE_DEFAULT_FOCUS?: string;
    readonly VITE_BASE_URL?: string;
    readonly VITE_DEV_API?: 'proxy' | 'direct';
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
