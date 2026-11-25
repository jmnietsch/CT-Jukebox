import fs from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

/**
 * Based on vite.config.ts from churchtools/extension-boilerplate (aaddfe6).
 * Added: a dev proxy for /api (first-party cookies, no CORS entry needed) and optional
 * HTTPS from mkcert files in .cert/ (needed for Safari, see README).
 */
export default ({ mode }: { mode: string }) => {
    const env = loadEnv(mode, process.cwd());
    process.env = { ...process.env, ...env };

    const target = env.VITE_BASE_URL;
    const useProxy = (env.VITE_DEV_API ?? 'proxy') !== 'direct' && Boolean(target);
    const certFile = '.cert/localhost.pem';
    const keyFile = '.cert/localhost-key.pem';
    const https =
        fs.existsSync(certFile) && fs.existsSync(keyFile)
            ? { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }
            : undefined;

    return defineConfig({
        base: `/ccm/${env.VITE_KEY}/`,
        server: {
            https,
            proxy: useProxy
                ? {
                      '/api': {
                          target,
                          changeOrigin: true,
                          secure: true,
                          // Make ChurchTools' cookies first-party for localhost.
                          cookieDomainRewrite: '',
                          configure: (proxy) => {
                              proxy.on('proxyReq', (proxyReq) => {
                                  // ChurchTools may compare Origin with its own host.
                                  if (proxyReq.getHeader('origin')) proxyReq.setHeader('origin', target);
                                  proxyReq.removeHeader('referer');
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
