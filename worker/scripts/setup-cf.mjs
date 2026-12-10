#!/usr/bin/env node
// One-time Cloudflare setup: creates the D1 database and KV namespace, writes their ids into
// wrangler.toml and applies schema.sql remotely. Requires `npx wrangler login` first.
//
// Equivalent manual commands:
//   npx wrangler d1 create tailguard
//   npx wrangler kv namespace create CACHE
//   (paste the ids into wrangler.toml)
//   npx wrangler d1 execute tailguard --remote --file=schema.sql

import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tomlPath = join(root, 'wrangler.toml')
const run = (cmd) => {
  console.log(`$ ${cmd}`)
  return execSync(cmd, { cwd: root, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] })
}

let toml = readFileSync(tomlPath, 'utf8')

if (toml.includes('database_id = "00000000-0000-0000-0000-000000000000"')) {
  const out = run('npx wrangler d1 create tailguard')
  const id = out.match(/"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/)?.[1]
  if (!id) throw new Error(`Could not find database_id in output:\n${out}`)
  toml = toml.replace('00000000-0000-0000-0000-000000000000', id)
  console.log(`D1 database_id = ${id}`)
} else console.log('D1 already configured, skipping create')

if (toml.includes('id = "00000000000000000000000000000000"')) {
  const out = run('npx wrangler kv namespace create CACHE')
  const id = out.match(/"?id"?\s*[:=]\s*"([0-9a-f]{32})"/)?.[1]
  if (!id) throw new Error(`Could not find KV id in output:\n${out}`)
  toml = toml.replace('00000000000000000000000000000000', id)
  console.log(`KV id = ${id}`)
} else console.log('KV already configured, skipping create')

writeFileSync(tomlPath, toml)
console.log(run('npx wrangler d1 execute tailguard --remote --file=schema.sql --yes'))
console.log('\nDone. Next: set secrets (npx wrangler secret put CG_API_KEY / RPC_URL) and run `npm run deploy`.')
