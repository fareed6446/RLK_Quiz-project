import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { adminScope } from './scope.js'
import {
  findAdminByEmail,
  findAdminById,
  getOrCreateAuthSecret,
  listAdmins,
} from './store.js'

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url')
}

function fromBase64Url(input) {
  return Buffer.from(input, 'base64url').toString('utf8')
}

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 64).toString('hex')
  return { salt, passwordHash: hash }
}

export function verifyPassword(password, salt, expectedHash) {
  const computed = scryptSync(String(password), salt, 64)
  const expected = Buffer.from(expectedHash, 'hex')
  if (computed.length !== expected.length) return false
  return timingSafeEqual(computed, expected)
}

function signToken(payload, secret) {
  const body = toBase64Url(JSON.stringify(payload))
  const sig = createHmac('sha256', secret).update(body).digest('base64url')
  return `${body}.${sig}`
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expectedSig = createHmac('sha256', secret).update(body).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expectedSig)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(fromBase64Url(body))
    if (!parsed.exp || Date.now() > parsed.exp) return null
    return parsed
  } catch {
    return null
  }
}

export function publicAdmin(admin) {
  return {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: ['department', 'hod', 'teacher'].includes(admin.role) ? admin.role : 'main',
    scope: ['department', 'hod', 'teacher'].includes(admin.role) ? adminScope(admin) : null,
    active: admin.active !== false,
    createdAt: admin.createdAt,
  }
}

export function extractBearerToken(headers = {}) {
  const header = headers.authorization || headers.Authorization || ''
  if (!header.startsWith('Bearer ')) return null
  return header.slice(7).trim() || null
}

export function createAuthService(envSecret) {
  async function resolveSecret() {
    if (envSecret && envSecret !== 'replace-for-production') return envSecret
    return getOrCreateAuthSecret()
  }

  return {
    async authenticateHeaders(headers) {
      const token = extractBearerToken(headers)
      if (!token) return null
      const secret = await resolveSecret()
      const payload = verifyToken(token, secret)
      if (!payload?.sub || payload.role !== 'admin') return null
      const admin = await findAdminById(payload.sub)
      // A password reset bumps tokenVersion, which signs out every existing session.
      if (!admin || admin.active === false || (payload.tv || 0) !== (admin.tokenVersion || 0)) return null
      return publicAdmin(admin)
    },

    async getStatus(headers) {
      const admins = await listAdmins()
      const user = await this.authenticateHeaders(headers)
      return { hasAdmin: admins.length > 0, user }
    },

    async login({ email, password }) {
      const cleanEmail = String(email || '').trim().toLowerCase()
      const cleanPassword = String(password || '')
      if (!cleanEmail || !cleanPassword) {
        const err = new Error('Email and password are required.')
        err.status = 400
        throw err
      }
      const admin = await findAdminByEmail(cleanEmail)
      if (!admin || !verifyPassword(cleanPassword, admin.salt, admin.passwordHash)) {
        const err = new Error('Invalid email or password.')
        err.status = 401
        throw err
      }
      if (admin.active === false) {
        const err = new Error('This account has been deactivated. Please contact the main administrator.')
        err.status = 403
        throw err
      }
      const secret = await resolveSecret()
      const token = signToken({ sub: admin.id, role: 'admin', tv: admin.tokenVersion || 0, exp: Date.now() + TOKEN_TTL_MS }, secret)
      return { token, user: publicAdmin(admin) }
    },
  }
}
