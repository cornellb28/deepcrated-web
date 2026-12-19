// Module resolution for running Next.js server modules under plain Node
// (strip-only TypeScript), for the integration script only:
//   '@/x'            -> <repo>/x, as tsconfig's paths does
//   extensionless    -> tries .ts, .tsx, /index.ts (Next's bundler resolves these)
//   'server-only'    -> an empty module (the package throws outside React Server
//                       Components; here we ARE the server)
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = new URL('../../', import.meta.url)
const EMPTY = 'data:text/javascript,export {}'

function withExtension(url) {
  const path = fileURLToPath(url)
  if (existsSync(path) && statSync(path).isFile()) return url
  for (const suffix of ['.ts', '.tsx', '/index.ts']) {
    if (existsSync(path + suffix)) return pathToFileURL(path + suffix).href
  }
  return url
}

export async function resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: EMPTY, shortCircuit: true }
  if (specifier.startsWith('@/')) {
    return { url: withExtension(new URL(specifier.slice(2), ROOT).href), shortCircuit: true }
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier, context.parentURL)
    if (!url.pathname.includes('/node_modules/')) {
      return { url: withExtension(url.href), shortCircuit: true }
    }
  }
  return next(specifier, context)
}
