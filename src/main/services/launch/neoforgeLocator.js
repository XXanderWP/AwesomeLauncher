const crypto = require('node:crypto')
const fs = require('fs-extra')
const path = require('node:path')

const NEOFORGE_MOD_TYPE = 'NeoForgeMod'
const NEOFORGE_LOCATOR_MODULE = 'ru.awesomecraft.launcher.neoforgelocator'

function isMinecraftAtLeast(version, minimum) {
  const parse = (value) => value.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const actual = parse(version)
  const expected = parse(minimum)
  for (let index = 0; index < Math.max(actual.length, expected.length); index++) {
    const difference = (actual[index] || 0) - (expected[index] || 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

function locatorGeneration(minecraftVersion) {
  return isMinecraftAtLeast(minecraftVersion, '1.20.5') ? 'modern-1.20.5' : 'legacy-1.20.1'
}

function safeManifestDirectory(serverId) {
  const readable = String(serverId)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  const hash = crypto.createHash('sha256').update(String(serverId)).digest('hex').slice(0, 12)
  return `${readable || 'server'}-${hash}`
}

function assertCentralModPath(root, candidate) {
  const resolved = path.resolve(candidate)
  const relative = path.relative(root, resolved)
  if (
    !relative ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative) ||
    path.extname(resolved).toLowerCase() !== '.jar'
  ) {
    throw new Error(`NeoForge pack mod is outside the central store: ${resolved}`)
  }
  if (!fs.pathExistsSync(resolved)) {
    throw new Error(`NeoForge pack mod is missing after repair: ${resolved}`)
  }
  return resolved
}

function writeNeoForgeModManifest(commonDir, serverId, mods) {
  const root = path.resolve(commonDir, 'mods', 'neoforge')
  fs.ensureDirSync(root)
  const manifestDir = path.join(commonDir, 'mod-manifests', safeManifestDirectory(serverId))
  const manifestPath = path.join(manifestDir, 'neoforge.list')
  fs.ensureDirSync(manifestDir)

  const entries = mods
    .filter((mod) => mod?.rawModule?.type === NEOFORGE_MOD_TYPE)
    .map((mod) => assertCentralModPath(root, mod.getPath()))
  fs.writeFileSync(
    manifestPath,
    ['# awesomecraft-neoforge-mod-manifest-v1', ...entries, ''].join('\n'),
    'utf8'
  )
  return { manifestPath, modRoot: root, entries }
}

function injectLocatorJvmArguments(args, locatorJar, manifestPath, modRoot, mainClass) {
  if (!fs.pathExistsSync(locatorJar)) {
    throw new Error(`Bundled NeoForge locator is missing: ${locatorJar}`)
  }
  const classpathIndex = args.findIndex((arg) => arg === '-cp' || arg === '--class-path')
  if (classpathIndex < 0 || typeof args[classpathIndex + 1] !== 'string') {
    throw new Error('NeoForge launch profile has no classpath for the AwesomeCraft locator')
  }
  const classpathEntries = args[classpathIndex + 1].split(path.delimiter)
  if (!classpathEntries.includes(locatorJar)) {
    classpathEntries.push(locatorJar)
    args[classpathIndex + 1] = classpathEntries.join(path.delimiter)
  }
  // Sodium keeps shared implementation classes in its outer container while
  // exposing the actual NeoForge mod as META-INF/jarjar/*-mod.jar. The
  // container must remain on the legacy classpath for those classes.
  try {
    const centralMods = fs
      .readFileSync(manifestPath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
    for (const modPath of centralMods) {
      if (
        path.basename(modPath).toLowerCase().startsWith('sodium-') &&
        !classpathEntries.includes(modPath)
      ) {
        classpathEntries.push(modPath)
      }
    }
    args[classpathIndex + 1] = classpathEntries.join(path.delimiter)
  } catch {
    // The locator will report an invalid manifest during launch if needed.
  }
  // BootstrapLauncher builds ModLauncher's BOOT layer from the legacy
  // classpath. Keep the named locator beside fml_loader there so its service
  // provider is visible to ServiceLoader in the same layer.
  const jvmOptions = [
    `-Dawesomecraft.neoforge.modManifest=${manifestPath}`,
    `-Dawesomecraft.neoforge.modRoot=${modRoot}`
  ]
  const mainClassIndex = mainClass ? args.findIndex((arg) => arg === mainClass) : -1
  args.splice(mainClassIndex >= 0 ? mainClassIndex : args.length, 0, ...jvmOptions)
  return args
}

module.exports = {
  NEOFORGE_MOD_TYPE,
  NEOFORGE_LOCATOR_MODULE,
  injectLocatorJvmArguments,
  locatorGeneration,
  safeManifestDirectory,
  writeNeoForgeModManifest
}
