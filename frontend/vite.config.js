import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiBaseUrl = env.VITE_API_BASE_URL?.trim()

  if (mode === 'production') {
    const firebaseVariables = [
      'VITE_FIREBASE_API_KEY',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_APP_ID',
    ]
    let apiUrl
    try {
      apiUrl = new URL(apiBaseUrl)
    } catch {
      throw new Error('Set VITE_API_BASE_URL to the full HTTPS URL of the production API, ending in /api.')
    }

    if (
      apiUrl.protocol !== 'https:'
      || !apiUrl.pathname.replace(/\/+$/, '').endsWith('/api')
      || apiUrl.search
      || apiUrl.hash
    ) {
      throw new Error('Set VITE_API_BASE_URL to the full HTTPS URL of the production API, ending in /api.')
    }

    const missingFirebaseVariables = firebaseVariables.filter(variable => !env[variable]?.trim())
    if (missingFirebaseVariables.length) {
      throw new Error(`Set the production Firebase web configuration: ${missingFirebaseVariables.join(', ')}.`)
    }
  }

  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000',
          changeOrigin: true,
        },
      },
    },
  }
})
