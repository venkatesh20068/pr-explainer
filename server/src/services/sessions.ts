import type { PrismaClient } from '@prisma/client';
import { type Encryptor, randomToken, sha256Hex } from '../lib/crypto.js';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface ActiveSession {
  sessionId: string;
  userId: string;
  login: string;
  avatarUrl: string | null;
  githubToken: string;
}

/**
 * Server-side sessions. The browser gets a random 256-bit value; the DB stores only its
 * SHA-256 hash plus the encrypted GitHub token.
 */
export class SessionStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly encryptor: Encryptor,
  ) {}

  /** Returns the raw cookie value. */
  async create(userId: string, githubToken: string): Promise<string> {
    const raw = randomToken(32);
    await this.prisma.session.create({
      data: {
        id: sha256Hex(raw),
        userId,
        accessTokenEnc: this.encryptor.encrypt(githubToken),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      },
    });
    return raw;
  }

  async get(raw: string | undefined): Promise<ActiveSession | null> {
    if (!raw || raw.length > 200) return null;
    const id = sha256Hex(raw);
    const session = await this.prisma.session.findUnique({ where: { id }, include: { user: true } });
    if (!session) return null;
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.destroy(id);
      return null;
    }
    const githubToken = this.encryptor.decrypt(session.accessTokenEnc);
    if (!githubToken) {
      // Secret rotated or data tampered with → treat as signed out.
      await this.destroy(id);
      return null;
    }
    return {
      sessionId: id,
      userId: session.userId,
      login: session.user.login,
      avatarUrl: session.user.avatarUrl,
      githubToken,
    };
  }

  /** Accepts the hashed id (sessionId). */
  async destroy(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  async destroyByRaw(raw: string | undefined): Promise<void> {
    if (raw) await this.destroy(sha256Hex(raw));
  }
}
