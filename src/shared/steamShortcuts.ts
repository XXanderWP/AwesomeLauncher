/**
 * Pure helpers for Steam's binary `shortcuts.vdf` (non-Steam games list).
 *
 * Format: type byte (0x00 object, 0x01 string, 0x02 uint32, 0x08 end),
 * NUL-terminated key, then the value. The root is a `shortcuts` object whose
 * children are keyed "0", "1", ... .
 */

export type VdfValue = string | number | VdfObject
export type VdfObject = Array<[string, VdfValue]>

const T_OBJECT = 0x00
const T_STRING = 0x01
const T_INT = 0x02
const T_END = 0x08

export const STEAM_SHORTCUT_NAME = 'AwesomeCraft Launcher'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(input: string): number {
  const bytes = Buffer.from(input, 'utf8')
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Unsigned 32-bit id Steam uses for non-Steam shortcuts (also the grid art file prefix). */
export function steamShortcutAppId(exe: string, appName: string): number {
  return (crc32(`${exe}${appName}`) | 0x80000000) >>> 0
}

export function parseVdf(buffer: Buffer): VdfObject {
  let pos = 0

  const readCString = (): string => {
    const end = buffer.indexOf(0, pos)
    if (end < 0) throw new Error('Malformed shortcuts.vdf: unterminated string')
    const value = buffer.toString('utf8', pos, end)
    pos = end + 1
    return value
  }

  const readObject = (): VdfObject => {
    const entries: VdfObject = []
    while (pos < buffer.length) {
      const type = buffer[pos++]
      if (type === T_END) return entries
      const key = readCString()
      if (type === T_OBJECT) {
        entries.push([key, readObject()])
      } else if (type === T_STRING) {
        entries.push([key, readCString()])
      } else if (type === T_INT) {
        if (pos + 4 > buffer.length) throw new Error('Malformed shortcuts.vdf: truncated int')
        entries.push([key, buffer.readUInt32LE(pos)])
        pos += 4
      } else {
        throw new Error(`Malformed shortcuts.vdf: unknown type 0x${type.toString(16)}`)
      }
    }
    return entries
  }

  return readObject()
}

export function serializeVdf(root: VdfObject): Buffer {
  const chunks: Buffer[] = []
  const cstr = (s: string): Buffer => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])])

  const writeObject = (entries: VdfObject): void => {
    for (const [key, value] of entries) {
      if (typeof value === 'string') {
        chunks.push(Buffer.from([T_STRING]), cstr(key), cstr(value))
      } else if (typeof value === 'number') {
        const int = Buffer.alloc(4)
        int.writeUInt32LE(value >>> 0)
        chunks.push(Buffer.from([T_INT]), cstr(key), int)
      } else {
        chunks.push(Buffer.from([T_OBJECT]), cstr(key))
        writeObject(value)
      }
    }
    chunks.push(Buffer.from([T_END]))
  }

  writeObject(root)
  return Buffer.concat(chunks)
}

function getEntry(obj: VdfObject, key: string): VdfValue | undefined {
  const lower = key.toLowerCase()
  return obj.find(([k]) => k.toLowerCase() === lower)?.[1]
}

/** Returns the list object under the root `shortcuts` key, creating it when absent. */
function shortcutsList(root: VdfObject, create: boolean): VdfObject | null {
  const found = root.find(([k]) => k.toLowerCase() === 'shortcuts')
  if (found && typeof found[1] === 'object') return found[1]
  if (!create) return null
  const list: VdfObject = []
  root.push(['shortcuts', list])
  return list
}

export interface SteamShortcutSpec {
  appName: string
  exe: string
  startDir: string
  icon: string
  launchOptions: string
}

export function buildShortcutEntry(spec: SteamShortcutSpec): VdfObject {
  return [
    ['appid', steamShortcutAppId(spec.exe, spec.appName)],
    ['AppName', spec.appName],
    ['Exe', spec.exe],
    ['StartDir', spec.startDir],
    ['icon', spec.icon],
    ['ShortcutPath', ''],
    ['LaunchOptions', spec.launchOptions],
    ['IsHidden', 0],
    ['AllowDesktopConfig', 1],
    ['AllowOverlay', 1],
    ['OpenVR', 0],
    ['Devkit', 0],
    ['DevkitGameID', ''],
    ['DevkitOverrideAppID', 0],
    ['LastPlayTime', 0],
    ['FlatpakAppID', ''],
    ['tags', [['0', 'AwesomeCraft']]]
  ]
}

export function findShortcutIndexes(root: VdfObject, appName: string): number[] {
  const list = shortcutsList(root, false)
  if (!list) return []
  const result: number[] = []
  list.forEach(([, value], index) => {
    if (typeof value !== 'object') return
    if (getEntry(value, 'AppName') === appName) result.push(index)
  })
  return result
}

export function getShortcutAppIds(root: VdfObject, appName: string): number[] {
  const list = shortcutsList(root, false)
  if (!list) return []
  return findShortcutIndexes(root, appName)
    .map((i) => getEntry(list[i][1] as VdfObject, 'appid'))
    .filter((v): v is number => typeof v === 'number')
}

/** Replace any existing entry with the same AppName and append otherwise. Keys are re-numbered. */
export function upsertShortcut(root: VdfObject, spec: SteamShortcutSpec): VdfObject {
  const list = shortcutsList(root, true) as VdfObject
  const kept = list
    .filter(([, v]) => typeof v === 'object' && getEntry(v, 'AppName') !== spec.appName)
    .map(([, v]) => v)
  kept.push(buildShortcutEntry(spec))
  list.splice(0, list.length, ...kept.map((v, i): [string, VdfValue] => [String(i), v]))
  return root
}

export function removeShortcut(root: VdfObject, appName: string): VdfObject {
  const list = shortcutsList(root, false)
  if (!list) return root
  const kept = list
    .filter(([, v]) => typeof v === 'object' && getEntry(v, 'AppName') !== appName)
    .map(([, v]) => v)
  list.splice(0, list.length, ...kept.map((v, i): [string, VdfValue] => [String(i), v]))
  return root
}

/** Steam launch option for shortcuts: executable path is quoted because AppImage paths can have spaces. */
export function quoteSteamExe(exe: string): string {
  return `"${exe.replace(/"/g, '\\"')}"`
}
