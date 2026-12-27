// Cifrado de la API Key del proveedor de IA en reposo (AES-256-GCM).
// La clave maestra vive SOLO en el entorno del servidor (AI_ENC_KEY);
// aquí se cifra/descifra el valor guardado en AiConfig.apiKeyCifrada.
// Formato almacenado: base64(iv) + ":" + base64(tag) + ":" + base64(datos)
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const ALGORITMO = 'aes-256-gcm'

/** La clave maestra como Buffer de 32 bytes; lanza si falta o no sirve. */
function claveMaestra(): Buffer {
  const raw = process.env.AI_ENC_KEY
  if (!raw) {
    throw new Error(
      'Falta AI_ENC_KEY en el entorno del servidor: genere una con `openssl rand -hex 32` y configúrela (ver .env.example). La API Key del proveedor de IA no se puede cifrar sin ella.'
    )
  }
  // Aceptamos hex de 64 caracteres (openssl rand -hex 32) o cualquier
  // string del que derivamos 32 bytes con SHA-256, para no romper setups
  // existentes con claves de otro formato.
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw)
  return buf.length === 32 ? buf : createHash('sha256').update(raw).digest()
}

/** Cifra un secreto → "iv:tag:datos" (base64). */
export function cifrar(texto: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITMO, claveMaestra(), iv)
  const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [iv.toString('base64'), tag.toString('base64'), datos.toString('base64')].join(':')
}

/** Descifra "iv:tag:datos"; lanza si la clave maestra no coincide. */
export function descifrar(cifrado: string): string {
  const [ivB64, tagB64, datosB64] = cifrado.split(':')
  if (!ivB64 || !tagB64 || !datosB64) throw new Error('API Key cifrada con formato inválido')
  const decipher = createDecipheriv(ALGORITMO, claveMaestra(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(datosB64, 'base64')),
    decipher.final(),
  ]).toString('utf8')
}

/** Hint no sensible para la UI: "••••1234". */
export function hint(apiKey: string): string {
  const limpio = apiKey.replace(/\s+/g, '')
  return `••••${limpio.slice(-4)}`
}

/** True si AI_ENC_KEY está presente (para avisar en la UI sin lanzar). */
export function cifradoDisponible(): boolean {
  return Boolean(process.env.AI_ENC_KEY)
}
