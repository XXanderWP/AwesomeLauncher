import { execFile } from 'child_process'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import {
  STEAM_SHORTCUT_NAME,
  getShortcutAppIds,
  parseVdf,
  quoteSteamExe,
  removeShortcut,
  serializeVdf,
  steamShortcutAppId,
  upsertShortcut,
  type VdfObject
} from '../../../shared/steamShortcuts'
import { resolveBundledIconPath, resolveLinuxExecPath } from './linuxDesktopShortcut'

const execFileAsync = promisify(execFile)

export interface SteamShortcutStatus {
  supported: boolean
  /** A Steam installation with at least one user profile was found. */
  steamFound: boolean
  installed: boolean
  steamRunning: boolean
  execPath: string
}

export function steamRootCandidates(home = os.homedir()): string[] {
  return [
    path.posix.join(home, '.local', 'share', 'Steam'),
    path.posix.join(home, '.steam', 'steam'),
    path.posix.join(home, '.steam', 'root'),
    path.posix.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
    path.posix.join(home, 'snap', 'steam', 'common', '.local', 'share', 'Steam')
  ]
}

/** Every `userdata/<id>` directory of every distinct Steam root (symlinks resolved). */
export async function findSteamUserDirs(home = os.homedir()): Promise<string[]> {
  const seenRoots = new Set<string>()
  const dirs: string[] = []
  for (const candidate of steamRootCandidates(home)) {
    let root: string
    try {
      root = await fs.realpath(candidate)
    } catch {
      continue
    }
    if (seenRoots.has(root)) continue
    seenRoots.add(root)
    const userdata = path.join(root, 'userdata')
    let entries: string[]
    try {
      entries = await fs.readdir(userdata)
    } catch {
      continue
    }
    for (const entry of entries) {
      // "0" and "anonymous" are not real accounts.
      if (!/^\d+$/.test(entry) || entry === '0') continue
      const dir = path.join(userdata, entry)
      if ((await fs.stat(dir)).isDirectory()) dirs.push(dir)
    }
  }
  return dirs
}

async function isSteamRunning(): Promise<boolean> {
  try {
    await execFileAsync('pgrep', ['-x', 'steam'], { timeout: 3000 })
    return true
  } catch {
    return false
  }
}

async function readShortcuts(file: string): Promise<VdfObject> {
  if (!(await fs.pathExists(file))) return []
  const buf = await fs.readFile(file)
  if (buf.length === 0) return []
  return parseVdf(buf)
}

function shortcutsFile(userDir: string): string {
  return path.join(userDir, 'config', 'shortcuts.vdf')
}

function gridDir(userDir: string): string {
  return path.join(userDir, 'config', 'grid')
}

/** Files Steam looks up in config/grid for a non-Steam shortcut. */
function gridArtNames(appId: number): string[] {
  return [
    `${appId}.png`,
    `${appId}p.png`,
    `${appId}_hero.png`,
    `${appId}_logo.png`,
    `${appId}_icon.png`
  ]
}

async function writeShortcutsAtomic(file: string, root: VdfObject): Promise<void> {
  await fs.ensureDir(path.dirname(file))
  if ((await fs.pathExists(file)) && !(await fs.pathExists(`${file}.awesomecraft.bak`))) {
    await fs.copy(file, `${file}.awesomecraft.bak`)
  }
  const tmp = `${file}.awesomecraft.tmp`
  await fs.writeFile(tmp, serializeVdf(root))
  await fs.move(tmp, file, { overwrite: true })
}

export async function getSteamShortcutStatus(): Promise<SteamShortcutStatus> {
  const execPath = resolveLinuxExecPath()
  if (process.platform !== 'linux') {
    return { supported: false, steamFound: false, installed: false, steamRunning: false, execPath }
  }
  const userDirs = await findSteamUserDirs()
  let installed = false
  for (const dir of userDirs) {
    try {
      const root = await readShortcuts(shortcutsFile(dir))
      if (getShortcutAppIds(root, STEAM_SHORTCUT_NAME).length > 0) installed = true
    } catch {
      // Unreadable profile: treat as not installed there.
    }
  }
  return {
    supported: true,
    steamFound: userDirs.length > 0,
    installed,
    steamRunning: await isSteamRunning(),
    execPath
  }
}

export async function installSteamShortcut(): Promise<SteamShortcutStatus> {
  if (process.platform !== 'linux') throw new Error('Steam shortcuts are only supported on Linux')
  const userDirs = await findSteamUserDirs()
  if (userDirs.length === 0) throw new Error('Steam installation not found')

  const execPath = resolveLinuxExecPath()
  const sourceIcon = resolveBundledIconPath()
  if (!(await fs.pathExists(sourceIcon))) throw new Error(`Bundled icon not found: ${sourceIcon}`)

  const exe = quoteSteamExe(execPath)
  const appId = steamShortcutAppId(exe, STEAM_SHORTCUT_NAME)

  for (const dir of userDirs) {
    const file = shortcutsFile(dir)
    const root = await readShortcuts(file)
    // Drop art of a previous entry whose appid changed (e.g. AppImage moved).
    for (const oldId of getShortcutAppIds(root, STEAM_SHORTCUT_NAME)) {
      if (oldId !== appId) await removeGridArt(dir, oldId)
    }

    const grid = gridDir(dir)
    await fs.ensureDir(grid)
    for (const name of gridArtNames(appId)) {
      await fs.copy(sourceIcon, path.join(grid, name), { overwrite: true })
    }
    const iconPath = path.join(grid, `${appId}_icon.png`)

    upsertShortcut(root, {
      appName: STEAM_SHORTCUT_NAME,
      exe,
      startDir: path.dirname(execPath),
      icon: iconPath,
      launchOptions: ''
    })
    await writeShortcutsAtomic(file, root)
  }
  return getSteamShortcutStatus()
}

async function removeGridArt(userDir: string, appId: number): Promise<void> {
  for (const name of gridArtNames(appId)) {
    await fs.remove(path.join(gridDir(userDir), name))
  }
}

export async function removeSteamShortcut(): Promise<SteamShortcutStatus> {
  if (process.platform !== 'linux') throw new Error('Steam shortcuts are only supported on Linux')
  for (const dir of await findSteamUserDirs()) {
    const file = shortcutsFile(dir)
    if (!(await fs.pathExists(file))) continue
    const root = await readShortcuts(file)
    const ids = getShortcutAppIds(root, STEAM_SHORTCUT_NAME)
    if (ids.length === 0) continue
    removeShortcut(root, STEAM_SHORTCUT_NAME)
    await writeShortcutsAtomic(file, root)
    for (const id of ids) await removeGridArt(dir, id)
  }
  return getSteamShortcutStatus()
}
