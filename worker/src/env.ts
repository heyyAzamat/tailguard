export interface Env {
  DB: D1Database
  CACHE: KVNamespace
  RL_GENERAL?: RateLimit
  RL_AUTH?: RateLimit

  APP_DOMAIN: string
  TREASURY_WALLET: string

  // secrets
  CG_API_KEY?: string
  RPC_URL?: string
  JUPITER_API_KEY?: string
  EXPO_ACCESS_TOKEN?: string
}

export type AppVars = { wallet: string | null }
export type AppEnv = { Bindings: Env; Variables: AppVars }
