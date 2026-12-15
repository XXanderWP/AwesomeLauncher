module ru.awesomecraft.launcher.neoforgelocator {
    requires fml_loader;

    provides net.neoforged.neoforgespi.locating.IModFileCandidateLocator
            with ru.awesomecraft.launcher.neoforge.modern.AwesomeCraftModLocator;
}
