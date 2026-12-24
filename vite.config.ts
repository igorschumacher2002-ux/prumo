import { copyFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** VITE_API_URL aponta para o servidor quando ele fica em outro endereço; BASE_PATH é o subcaminho do site. */
const api = process.env.VITE_API_URL
const pages: Plugin = {
  name: 'site-estatico', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'${api ? ` ${new URL(api).origin}` : ''}; object-src 'none'; base-uri 'self'; form-action 'self'` } }],
  // O GitHub Pages entrega este arquivo em endereços internos como /metas; o app abre a tela certa.
  closeBundle: () => copyFileSync('dist/index.html', 'dist/404.html'),
}
export default defineConfig({
  root: 'web',
  base: process.env.BASE_PATH || '/',
  plugins: [react(), pages],
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1100 },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
})
