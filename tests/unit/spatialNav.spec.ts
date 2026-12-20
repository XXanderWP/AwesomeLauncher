import { pickSpatialTarget, stickDirection, type NavRect } from '../../src/shared/spatialNav'
import {
  buildShortcutEntry,
  crc32,
  findShortcutIndexes,
  getShortcutAppIds,
  parseVdf,
  quoteSteamExe,
  removeShortcut,
  serializeVdf,
  steamShortcutAppId,
  upsertShortcut,
  type VdfObject
} from '../../src/shared/steamShortcuts'
import { isSteamGameMode } from '../../src/shared/steamMode'
import { steamRootCandidates } from '../../src/main/services/desktop/steamShortcut'

const box = (left: number, top: number, w = 100, h = 40): NavRect => ({
  left,
  top,
  width: w,
  height: h
})

describe('spatialNav', () => {
  it('moves along the requested axis preferring aligned neighbours', () => {
    const current = box(0, 0)
    const cands = [box(0, 100), box(300, 0), box(120, 0), box(0, -100)]
    expect(pickSpatialTarget(current, cands, 'down')).toBe(0)
    expect(pickSpatialTarget(current, cands, 'right')).toBe(2)
    expect(pickSpatialTarget(current, cands, 'up')).toBe(3)
    expect(pickSpatialTarget(current, cands, 'left')).toBe(-1)
  })

  it('maps stick axes with a dead zone', () => {
    expect(stickDirection(0.2, 0.3)).toBeNull()
    expect(stickDirection(0.9, 0.1)).toBe('right')
    expect(stickDirection(-0.1, -0.8)).toBe('up')
  })
})

describe('steam shortcuts vdf', () => {
  const spec = {
    appName: 'AwesomeCraft Launcher',
    exe: quoteSteamExe('/home/u/My Apps/Awesome.AppImage'),
    startDir: '/home/u/My Apps',
    icon: '/icon.png',
    launchOptions: ''
  }

  it('matches Steam crc32 shortcut ids', () => {
    expect(crc32('123456789')).toBe(0xcbf43926)
    expect(steamShortcutAppId(spec.exe, spec.appName) & 0x80000000).not.toBe(0)
  })

  it('round-trips and upserts/removes entries', () => {
    const root: VdfObject = [['shortcuts', []]]
    upsertShortcut(root, spec)
    upsertShortcut(root, { ...spec, startDir: '/other' })
    const parsed = parseVdf(serializeVdf(root))
    expect(findShortcutIndexes(parsed, spec.appName)).toHaveLength(1)
    expect(getShortcutAppIds(parsed, spec.appName)).toEqual([
      steamShortcutAppId(spec.exe, spec.appName)
    ])
    removeShortcut(parsed, spec.appName)
    expect(findShortcutIndexes(parsed, spec.appName)).toHaveLength(0)
    expect(buildShortcutEntry(spec).find(([k]) => k === 'Exe')?.[1]).toBe(spec.exe)
  })

  it('keeps foreign entries untouched', () => {
    const root: VdfObject = [
      [
        'shortcuts',
        [
          [
            '0',
            [
              ['AppName', 'Other'],
              ['appid', 5]
            ]
          ]
        ]
      ]
    ]
    upsertShortcut(root, spec)
    const parsed = parseVdf(serializeVdf(root))
    expect(findShortcutIndexes(parsed, 'Other')).toEqual([0])
    expect(findShortcutIndexes(parsed, spec.appName)).toEqual([1])
  })

  it('lists Steam roots and detects Game Mode', () => {
    expect(steamRootCandidates('/home/u')[0]).toBe('/home/u/.local/share/Steam')
    expect(isSteamGameMode({ GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0' }, 'linux')).toBe(true)
    expect(isSteamGameMode({ SteamGameId: '1' }, 'linux')).toBe(false)
    expect(isSteamGameMode({ GAMESCOPE_WAYLAND_DISPLAY: 'x' }, 'win32')).toBe(false)
  })
})
