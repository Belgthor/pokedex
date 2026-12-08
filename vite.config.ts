import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// MongoDB's connection-string parser reaches `tr46`, which does a CJS
// `require("punycode/")`. Workerd has no runtime `require`, and Vite's
// dependency optimizer cannot resolve the trailing-slash specifier, so teach
// the optimizer where that module lives and let it inline the file.
const punycode = fileURLToPath(
  new URL('./node_modules/punycode/punycode.js', import.meta.url),
)
const resolvePunycode = {
  name: 'resolve-punycode-slash',
  resolveId(id: string) {
    if (id === 'punycode/') return punycode
    return null
  },
}

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    web_app: {
      optimizeDeps: {
        include: ['mongodb'],
        rolldownOptions: { plugins: [resolvePunycode] },
      },
    },
  },
})
