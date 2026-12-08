import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import { VitePWA } from 'vite-plugin-pwa'

const BASE_PATH = '/ContextVocab/'

export default defineConfig({
  base: BASE_PATH,
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'icons/apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png'
      ],
      manifest: {
        name: 'ContextVocab · 语境背词',
        short_name: 'ContextVocab',
        description:
          'Context-first vocabulary builder & FSRS spaced repetition for English and Cantonese (Words.hk)',
        lang: 'zh-CN',
        display: 'standalone',
        start_url: BASE_PATH,
        scope: BASE_PATH,
        theme_color: '#1a56db',
        background_color: '#f8fafc',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        globIgnores: ['**/dict/**'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.includes('/dict/') && url.pathname.endsWith('.json'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'wordshk-dict-v2',
              expiration: {
                maxEntries: 64
              }
            }
          }
        ]
      }
    })
  ]
})
