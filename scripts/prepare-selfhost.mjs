import { copyFileSync, existsSync, rmSync } from 'node:fs'

// `wrangler dev` reads .dev.vars from the directory of the config file, and the
// built Worker config lives in dist/web_app. Copy the project's .dev.vars there
// so a self-hosted run picks up MONGODB_URI and the auth settings.
const source = '.dev.vars'
const target = 'dist/web_app/.dev.vars'

if (existsSync(source)) {
  copyFileSync(source, target)
  console.log('Self-host: using .dev.vars from the project root.')
} else {
  rmSync(target, { force: true })
  console.log('Self-host: no .dev.vars found, reading configuration from the environment.')
}
