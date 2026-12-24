import fs from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import { isModeId, MODE_IDS } from './src/modes';

/**
 * Based on vite.config.ts from churchtools/extension-boilerplate (aaddfe6).
 * Added for local development only:
 * - a proxy for /api, so cookies are first-party and no CORS entry is needed;
 * - the proxy adds `Authorization: Login <CT_LOGIN_TOKEN>` on the server side, so the test
 *   account's token never reaches browser code (header format from our instance's OpenAPI
 *   spec, securityScheme "Login-Token-Header");
 * - optional HTTPS from mkcert files in .cert/ (Safari, see README).
 */
/**
 * Build settings: extension.config.json holds the key (ChurchTools "shorty", baked into the
 * asset paths), the default display name and the default mode ("focus", an id from src/modes.ts).
 * VITE_KEY / VITE_APP_NAME / VITE_DEFAULT_FOCUS override them for one build; "flavours" lists
 * the builds `npm run release` makes. In ChurchTools the name the admin gives the extension
 * wins at runtime (utils/appName), and the modes chosen in Verwaltung win over the default.
 */
const buildConfig = JSON.parse(fs.readFileSync(new URL('./extension.config.json', import.meta.url), 'utf8')) as {
    key: string;
    name: string;
    focus?: string;
};
export const DEFAULT_KEY = buildConfig.key;
export const DEFAULT_NAME = buildConfig.name;
export const DEFAULT_BUILD_FOCUS = buildConfig.focus ?? 'songs';

function escapeHtml(text: string): string {
    return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
}

export default ({ mode, command }: { mode: string; command: 'serve' | 'build' }) => {
    // '' prefix: also read non-VITE_ variables, but only VITE_* are exposed to the client.
    const env = loadEnv(mode, process.cwd(), '');
    const key = env.VITE_KEY || DEFAULT_KEY;
    const name = env.VITE_APP_NAME || DEFAULT_NAME;
    const focus = env.VITE_DEFAULT_FOCUS || DEFAULT_BUILD_FOCUS;
    if (!isModeId(focus)) throw new Error(`Invalid default focus "${focus}" (${MODE_IDS.join(' | ')})`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) throw new Error(`Invalid extension key "${key}" (a-z, 0-9, -)`);
    const target = env.VITE_BASE_URL || env.CT_BASE_URL;
    const token = command === 'serve' ? env.CT_LOGIN_TOKEN : undefined;
    const useProxy = command === 'serve' && (env.VITE_DEV_API ?? 'proxy') !== 'direct' && Boolean(target);

    const certFile = '.cert/localhost.pem';
    const keyFile = '.cert/localhost-key.pem';
    const https =
        fs.existsSync(certFile) && fs.existsSync(keyFile)
            ? { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }
            : undefined;

    return defineConfig({
        base: `/ccm/${key}/`,
        plugins: [
            {
                name: 'app-name-in-html',
                transformIndexHtml: (html: string) => html.replaceAll('%APP_NAME%', escapeHtml(name)),
            },
        ],
        define: {
            'import.meta.env.VITE_KEY': JSON.stringify(key),
            'import.meta.env.VITE_APP_NAME': JSON.stringify(name),
            'import.meta.env.VITE_DEFAULT_FOCUS': JSON.stringify(focus),
            'import.meta.env.VITE_BASE_URL': JSON.stringify(command === 'serve' ? (target ?? '') : ''),
        },
        server: {
            https,
            // Never expose the token-injecting proxy to the network.
            host: 'localhost',
            proxy: useProxy
                ? {
                      '/api': {
                          target,
                          changeOrigin: true,
                          secure: true,
                          cookieDomainRewrite: '',
                          configure: (proxy) => {
                              proxy.on('proxyReq', (proxyReq, req) => {
                                  if (proxyReq.getHeader('origin')) proxyReq.setHeader('origin', target!);
                                  proxyReq.removeHeader('referer');
                                  // The diagnostics page's "anonymous" probe must not be logged in.
                                  if (req.headers['x-diagnose-anonymous']) {
                                      proxyReq.removeHeader('cookie');
                                      proxyReq.removeHeader('x-diagnose-anonymous');
                                      return;
                                  }
                                  if (token) proxyReq.setHeader('authorization', `Login ${token}`);
                              });
                              proxy.on('proxyRes', (proxyRes) => {
                                  const cookies = proxyRes.headers['set-cookie'];
                                  if (!cookies || https) return;
                                  // On plain http://localhost, Safari drops Secure/SameSite=None cookies.
                                  proxyRes.headers['set-cookie'] = cookies.map((c) =>
                                      c.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=None/gi, '; SameSite=Lax'),
                                  );
                              });
                          },
                      },
                  }
                : undefined,
        },
    });
};
