package ru.awesomecraft.launcher.neoforge.modern;

import net.neoforged.neoforgespi.ILaunchContext;
import net.neoforged.neoforgespi.locating.IDiscoveryPipeline;
import net.neoforged.neoforgespi.locating.IModFileCandidateLocator;
import net.neoforged.neoforgespi.locating.IncompatibleFileReporting;
import net.neoforged.neoforgespi.locating.ModFileDiscoveryAttributes;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.net.URL;
import java.net.URLClassLoader;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Loads only pack JARs selected by AwesomeCraftLauncher for this server. */
public final class AwesomeCraftModLocator implements IModFileCandidateLocator {
    private static final String MANIFEST_PROPERTY = "awesomecraft.neoforge.modManifest";
    private static final String ROOT_PROPERTY = "awesomecraft.neoforge.modRoot";

    @Override
    public void findCandidates(ILaunchContext context, IDiscoveryPipeline pipeline) {
        List<Path> candidates = readCandidates();
        for (Path candidate : candidates) {
            if (!addNestedModJars(candidate, pipeline, this)) {
                pipeline.addPath(candidate, ModFileDiscoveryAttributes.DEFAULT.withLocator(this),
                        IncompatibleFileReporting.WARN_ALWAYS);
            }
        }
        // Some NeoForge mods (notably Sodium) provide additional candidate
        // locators from META-INF/services inside the mod JAR itself. Those
        // services are normally discovered when the JAR is in the vanilla
        // mods directory, but a custom locator is invoked too late for the
        // JVM ServiceLoader to see them. Discover and invoke them explicitly.
        invokeEmbeddedLocators(context, pipeline, candidates);
    }

    private static boolean addNestedModJars(Path candidate, IDiscoveryPipeline pipeline,
                                            IModFileCandidateLocator locator) {
        try (JarFile jar = new JarFile(candidate.toFile())) {
            var nested = jar.stream()
                    .filter(entry -> !entry.isDirectory()
                            && entry.getName().startsWith("META-INF/jarjar/")
                            && entry.getName().endsWith(".jar"))
                    .toList();
            boolean containsMod = nested.stream().anyMatch(entry -> entry.getName().endsWith("-mod.jar"));
            if (containsMod) nested.forEach(entry -> addNestedJar(jar, entry, pipeline, locator));
            return containsMod;
        } catch (IOException ignored) {
            // The regular candidate has already been registered; NeoForge
            // will report malformed nested metadata in its normal scan.
        }
        return false;
    }

    private static void addNestedJar(JarFile jar, JarEntry entry, IDiscoveryPipeline pipeline,
                                     IModFileCandidateLocator locator) {
        try {
            Path extracted = Files.createTempFile("awesomecraft-neoforge-mod-", ".jar");
            extracted.toFile().deleteOnExit();
            try (InputStream input = jar.getInputStream(entry);
                 OutputStream output = Files.newOutputStream(extracted)) {
                input.transferTo(output);
            }
            pipeline.addPath(extracted, ModFileDiscoveryAttributes.DEFAULT.withLocator(locator),
                    IncompatibleFileReporting.WARN_ALWAYS);
        } catch (IOException ignored) {
            // Keep the parent mod available even if an optional nested mod
            // cannot be materialized.
        }
    }

    private static void invokeEmbeddedLocators(
            ILaunchContext context, IDiscoveryPipeline pipeline, List<Path> candidates) {
        Set<String> invoked = new HashSet<>();
        for (Path candidate : candidates) {
            try (URLClassLoader loader = new URLClassLoader(
                    new URL[]{candidate.toUri().toURL()}, AwesomeCraftModLocator.class.getClassLoader())) {
                String services = "META-INF/services/" + IModFileCandidateLocator.class.getName();
                try (InputStream stream = loader.getResourceAsStream(services)) {
                    if (stream == null) continue;
                    List<String> providers = new String(stream.readAllBytes(), StandardCharsets.UTF_8)
                            .lines().map(String::trim)
                            .filter(line -> !line.isEmpty() && !line.startsWith("#"))
                            .toList();
                    for (String provider : providers) {
                        IModFileCandidateLocator locator = (IModFileCandidateLocator)
                                Class.forName(provider, true, loader).getDeclaredConstructor().newInstance();
                    if (locator.getClass().equals(AwesomeCraftModLocator.class)
                            || !invoked.add(locator.getClass().getName())) {
                        continue;
                    }
                    locator.findCandidates(context, pipeline);
                    }
                }
            } catch (ReflectiveOperationException | IOException | RuntimeException error) {
                // A broken optional service must not prevent the regular mod
                // from loading; NeoForge will report the affected mod later.
            }
        }
    }

    private static List<Path> readCandidates() {
        String manifestValue = System.getProperty(MANIFEST_PROPERTY);
        if (manifestValue == null || manifestValue.isBlank()) {
            return List.of();
        }

        try {
            Path root = requireRealDirectory(System.getProperty(ROOT_PROPERTY));
            Path manifest = Path.of(manifestValue).toAbsolutePath().normalize();
            return Files.readAllLines(manifest, StandardCharsets.UTF_8).stream()
                    .map(String::trim)
                    .filter(line -> !line.isEmpty() && !line.startsWith("#"))
                    .map(line -> validateJar(root, line))
                    .toList();
        } catch (IOException | RuntimeException error) {
            throw new IllegalStateException("Cannot read AwesomeCraft NeoForge mod manifest", error);
        }
    }

    private static Path requireRealDirectory(String value) throws IOException {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Missing JVM property " + ROOT_PROPERTY);
        }
        Path root = Path.of(value).toRealPath();
        if (!Files.isDirectory(root)) {
            throw new IllegalArgumentException("NeoForge mod root is not a directory: " + root);
        }
        return root;
    }

    private static Path validateJar(Path root, String value) {
        try {
            Path candidate = Path.of(value).toRealPath();
            if (!candidate.startsWith(root) || !Files.isRegularFile(candidate)
                    || !candidate.getFileName().toString().toLowerCase().endsWith(".jar")) {
                throw new IllegalArgumentException("Invalid central NeoForge mod path: " + candidate);
            }
            return candidate;
        } catch (IOException error) {
            throw new IllegalArgumentException("Missing central NeoForge mod: " + value, error);
        }
    }
}
