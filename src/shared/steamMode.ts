/**
 * True when the launcher was started by Steam in Big Picture / SteamOS Game Mode
 * (gamescope session or a Steam-launched non-Steam shortcut).
 */
export function isSteamGameMode(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform !== 'linux') return false
  if (env.GAMESCOPE_WAYLAND_DISPLAY) return true
  if ((env.XDG_CURRENT_DESKTOP || '').toLowerCase().includes('gamescope')) return true
  // SteamGameId alone is set for desktop-mode launches too; SteamTenfoot marks Big Picture.
  return Boolean(env.SteamGameId) && env.SteamTenfoot === '1'
}
