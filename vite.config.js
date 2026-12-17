import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Libraries go in their own files: they rarely change, so browsers keep them cached across deploys.
const vendor = (id) => {
  if (!id.includes('node_modules')) return
  if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react'
  if (id.includes('@supabase')) return 'supabase'
}

export default defineConfig({
  plugins: [react()],
  server: { port: 5180 },
  build: { rollupOptions: { output: { manualChunks: vendor } } },
})
