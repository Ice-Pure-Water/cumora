import { resolve } from 'node:path'

export function serverListenOptions(host: string, port: number): { port: number; host?: string } {
  return host ? { port, host } : { port }
}

export function resolveUploadDirectory(cwd: string, override?: string): string {
  return resolve(override || resolve(cwd, 'server/uploads'))
}
