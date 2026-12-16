import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

function injectSeoMeta(): Plugin {
  const siteUrl = process.env.SITE_URL?.trim();
  return {
    name: 'vivid-seo-canonical',
    transformIndexHtml(html) {
      if (!siteUrl) return html;
      const canonical = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
      const metaBlock = [
        `    <link rel="canonical" href="${canonical}" />`,
        `    <meta name="description" content="Vivid Console — Official multi-cluster distributed Actor Model management, live curved-mesh communication visualization, Virtual Actor routing, Raft coordination, and RBAC control plane." />`,
        `    <meta name="robots" content="index, follow, max-image-preview:large" />`,
      ].join('\n');
      return html.replace('</head>', `${metaBlock}\n  </head>`);
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss(), injectSeoMeta()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
