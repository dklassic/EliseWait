plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

val generated = layout.buildDirectory.dir("generated/mobile")
val repositoryRoot = rootDir.resolve("../..")
val prepareRust by tasks.registering(Exec::class) {
    workingDir(repositoryRoot)
    commandLine("bash", "scripts/build-android-rust.sh", generated.get().asFile.absolutePath)
    inputs.files(fileTree(repositoryRoot.resolve("crates/trash-core")), fileTree(repositoryRoot.resolve("crates/trash-mobile")),
        repositoryRoot.resolve("Cargo.lock"), repositoryRoot.resolve("scripts/build-android-rust.sh"))
    outputs.dir(generated)
}
android {
    namespace = "tw.elisewait.core"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    ndkVersion = "28.2.13676358"
    defaultConfig { minSdk = 26 }
    sourceSets["main"].apply {
        java.srcDir(generated.map { it.dir("kotlin") })
        jniLibs.srcDir(generated.map { it.dir("jniLibs") })
    }
}
kotlin { jvmToolchain(17) }
tasks.named("preBuild") { dependsOn(prepareRust) }

dependencies {
    implementation("net.java.dev.jna:jna:5.17.0@aar")
}
