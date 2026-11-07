import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleBackendRequest } from './server/index.js';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'sejda-backend-middleware',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          try {
            const handled = await handleBackendRequest(req, res);
            if (!handled) {
              next();
            }
          } catch (err) {
            next(err);
          }
        });
      }
    },
    {
      name: 'strip-stylesheet-crossorigin',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          // Remove crossorigin attribute from same-origin stylesheet links to prevent
          // Chrome preload credentials mode mismatch:
          // "A preload for '...' is found, but is not used because the request credentials mode does not match. Consider taking a look at crossorigin attribute."
          return html
            .replace(/<link\s+rel="stylesheet"\s+crossorigin(?:\s*=\s*["'][^"']*["'])?\s+href="([^"]+)">/gi, '<link rel="stylesheet" href="$1">')
            .replace(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s+crossorigin(?:\s*=\s*["'][^"']*["'])?>/gi, '<link rel="stylesheet" href="$1">')
            .replace(/<link\s+crossorigin(?:\s*=\s*["'][^"']*["'])?\s+rel="stylesheet"\s+href="([^"]+)">/gi, '<link rel="stylesheet" href="$1">');
        }
      }
    }
  ],
  server: {
    host: '0.0.0.0',
    port: 5173
  }
});
