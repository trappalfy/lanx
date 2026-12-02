import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for agent keys. Layout: 12-byte iv, 16-byte tag, ciphertext. The owner and
 * agent addresses are authenticated, so a blob cannot be moved to another row.
 */
export class Vault {
  private keys = new Map<number, Buffer>();

  constructor(current: Buffer, readonly version = 1, old: ReadonlyMap<number, Buffer> = new Map()) {
    for (const [v, k] of old) this.keys.set(v, check(k));
    this.keys.set(version, check(current));
  }

  static aad(user: string, agent: string): Buffer {
    return Buffer.from(`lanx:agent:${user.toLowerCase()}:${agent.toLowerCase()}`);
  }

  seal(plain: string, aad: Buffer): { blob: Buffer; version: number } {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keys.get(this.version) as Buffer, iv);
    c.setAAD(aad);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return { blob: Buffer.concat([iv, c.getAuthTag(), ct]), version: this.version };
  }

  open(blob: Buffer, version: number, aad: Buffer): string {
    const k = this.keys.get(version);
    if (!k) throw new Error(`no encryption key for version ${version}`);
    const d = createDecipheriv('aes-256-gcm', k, blob.subarray(0, 12));
    d.setAAD(aad);
    d.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString('utf8');
  }
}

function check(k: Buffer): Buffer {
  if (k.length !== 32) throw new Error('encryption key must be 32 bytes');
  return k;
}
