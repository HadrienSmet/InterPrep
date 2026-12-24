/// <reference types="vitest/config" />
import { defineConfig, loadEnv, Plugin, ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

/** Current Scaleway region of both buckets: override with VITE_S3_URL (ideally `<endpoint>/<bucket>/`). */
const DEFAULT_S3_URL = "https://s3.nl-ams.scw.cloud";

/**
 * Content Security Policy injected as a <meta> tag in production builds only (the dev server needs inline scripts
 * for React Fast Refresh). Its main job is to limit what an injected script could do with the in-memory AES key:
 * no foreign script, no exfiltration through fetch / images / forms to an origin other than the API and the bucket.
 * Directives a <meta> CSP ignores (frame-ancestors) are sent as headers by netlify.toml.
 */
const contentSecurityPolicy = (env: Record<string, string>): Plugin => {
    const connectSources = ["'self'", "blob:", env.VITE_API_URL, env.VITE_S3_URL || DEFAULT_S3_URL]
        .filter((source): source is string => !!source);
    const policy = [
        "default-src 'self'",
        // pdf.js decodes some image formats (JPX, JBIG2) and ICC profiles with WebAssembly
        "script-src 'self' 'wasm-unsafe-eval'",
        "worker-src 'self'",
        // React and react-pdf set inline style attributes
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        `connect-src ${connectSources.join(" ")}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
    ].join("; ");

    return ({
        name: "content-security-policy",
        apply: "build",
        transformIndexHtml: () => [{
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content: policy },
            injectTo: "head-prepend",
        }],
    });
};

/** Deployed commit as a <meta name="leonor-build"> tag, read by the smoke workflow (COMMIT_REF: set by deploy.yml). */
const buildMarker = (): Plugin => ({
    name: "build-marker",
    apply: "build",
    transformIndexHtml: () => [{
        tag: "meta",
        attrs: { name: "leonor-build", content: process.env.COMMIT_REF ?? "local" },
        injectTo: "head",
    }],
});

/**
 * `pnpm dev --target staging|prod` (scripts/dev.mjs) sets REMOTE_API_URL and VITE_API_URL=/remote-api: the API calls
 * stay same-origin and are forwarded to the deployed API. The Origin header is dropped because the API only allows its
 * own web origin (CORS); the refresh token cookie (Path=/auth) is re-pathed so the browser sends it back.
 */
const remoteApiProxy = (): Record<string, ProxyOptions> | undefined => {
    const target = process.env.REMOTE_API_URL;
    if (!target) {
        return (undefined);
    }

    return ({
        "/remote-api": {
            target,
            changeOrigin: true,
            rewrite: (requestPath) => requestPath.replace(/^\/remote-api/, ""),
            cookiePathRewrite: { "/auth": "/remote-api/auth" },
            configure: (proxy) => {
                proxy.on("proxyReq", (request) => {
                    request.removeHeader("origin");
                });
            },
        },
    });
};

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
    plugins: [react(), contentSecurityPolicy(loadEnv(mode, process.cwd(), "VITE_")), buildMarker()],
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "src"),
        },
    },
    // WEB_PORT comes from .worktree.env (pnpm wt:setup / pnpm dev); strictPort fails instead of silently taking the next port
    server: {
        port: Number(process.env.WEB_PORT) || 5173,
        strictPort: true,
        proxy: remoteApiProxy(),
    },
    test: {
        environment: "jsdom",
        // Worker threads start noticeably faster than the default child processes (notably on Windows).
        pool: "threads",
        setupFiles: ["./src/test/setup.ts"],
        include: ["src/**/*.test.{ts,tsx}"],
        restoreMocks: true,
        unstubEnvs: true,
        unstubGlobals: true,
        coverage: {
            provider: "v8",
            reporter: ["text-summary", "text", "html"],
            include: ["src/**/*.{ts,tsx}"],
            exclude: [
                "src/**/*.test.{ts,tsx}",
                "src/test/**",
                "src/**/index.ts",
                "src/**/*.types.ts",
                "src/**/types.ts",
                "src/main.tsx",
                "src/vite-env.d.ts",
            ],
        },
    },
}));
