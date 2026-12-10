import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ApiError, ErrorCode } from '../../shared/api'

export class ApiErr extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }
  toJSON(): ApiError {
    return { error: this.message, code: this.code }
  }
}

export const badRequest = (msg: string) => new ApiErr(400, 'bad_request', msg)
export const unauthorized = (msg = 'Sign in required') => new ApiErr(401, 'unauthorized', msg)
export const forbidden = (msg: string) => new ApiErr(403, 'forbidden', msg)
export const notFound = (msg = 'Not found') => new ApiErr(404, 'not_found', msg)
export const conflict = (msg: string) => new ApiErr(409, 'conflict', msg)
export const limitReached = (msg: string) => new ApiErr(403, 'limit_reached', msg)
export const rateLimited = (msg = 'Too many requests, slow down') => new ApiErr(429, 'rate_limited', msg)
export const upstream = (msg = 'Market data provider is unavailable, try again shortly') =>
  new ApiErr(502, 'upstream', msg)

/** Error from an upstream HTTP API. Message is internal (never sent to clients as-is). */
export class UpstreamError extends Error {
  constructor(
    readonly service: 'coingecko' | 'rpc' | 'jupiter' | 'expo',
    readonly status: number,
    message: string,
  ) {
    super(`${service} ${status}: ${message}`)
  }
}
