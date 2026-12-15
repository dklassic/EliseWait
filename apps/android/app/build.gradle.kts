plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val repositoryRoot = rootDir.resolve("../..")
val sorting = layout.buildDirectory.dir("generated/assets/sorting")
val prepareSorting by tasks.registering(Exec::class) {
    workingDir(repositoryRoot)
    commandLine("bash", "scripts/build-mobile-sorting.sh", sorting.get().asFile.absolutePath)
    // With a prebuilt release, gradle receives the same validated artifacts as iOS.
    inputs.dir(providers.environmentVariable("ELISE_RELEASE_DIR").orElse(repositoryRoot.resolve("data").absolutePath))
    inputs.files(fileTree(repositoryRoot.resolve("scripts")), fileTree(repositoryRoot.resolve("crates")),
        repositoryRoot.resolve("Cargo.lock"))
    outputs.dir(sorting)
}
android {
    namespace = "tw.elisewait.app"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = "tw.elisewait.app"
        minSdk = 26
        targetSdk = 36
        versionCode = providers.environmentVariable("ELISE_BUILD_NUMBER").orElse("1").get().toInt()
        versionName = "0.1.0"
        val style = providers.environmentVariable("ELISE_MAP_STYLE_URL").orElse("").get()
        require(style.isEmpty() || (style.startsWith("https://") && style.none { it == '"' || it == '\\' || it.isISOControl() }))
        buildConfigField("String", "MAP_STYLE_URL", "\"$style\"")
        val properties = mapOf(
            "FIREBASE_APP_ID" to "ELISE_FIREBASE_APP_ID",
            "FIREBASE_PROJECT_ID" to "ELISE_FIREBASE_PROJECT_ID",
            "FIREBASE_SENDER_ID" to "ELISE_FIREBASE_SENDER_ID",
            "FIREBASE_API_KEY" to "ELISE_FIREBASE_API_KEY",
            "API_ORIGIN" to "ELISE_API_ORIGIN",
        )
        for ((name, variable) in properties) {
            val default = if (name == "API_ORIGIN") "https://elise-wait.chosenconcept.workers.dev" else ""
            val value = providers.environmentVariable(variable).orElse(default).get()
            require(value.none { it == '"' || it == '\\' || it.isISOControl() })
            require(name != "API_ORIGIN" || value.startsWith("https://"))
            buildConfigField("String", name, "\"$value\"")
        }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        ndk { abiFilters.addAll(listOf("arm64-v8a", "x86_64")) }
    }
    val signingPath = providers.environmentVariable("ELISE_ANDROID_KEYSTORE").orNull
    if (signingPath != null) {
        val production = signingConfigs.create("production") {
            storeFile = file(signingPath)
            storePassword = providers.environmentVariable("ELISE_ANDROID_KEYSTORE_PASSWORD").get()
            keyAlias = providers.environmentVariable("ELISE_ANDROID_KEY_ALIAS").get()
            keyPassword = providers.environmentVariable("ELISE_ANDROID_KEY_PASSWORD").get()
        }
        buildTypes.getByName("release").signingConfig = production
    }
    buildFeatures { compose = true; buildConfig = true }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/assets"))
}
kotlin { jvmToolchain(17) }
tasks.named("preBuild") { dependsOn(prepareSorting) }

dependencies {
    implementation(project(":core"))
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("org.maplibre.gl:android-sdk:11.13.5")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.android.gms:play-services-location:21.3.0")
    implementation("com.google.firebase:firebase-messaging:24.1.1")
    implementation(platform("androidx.compose:compose-bom:2025.05.01"))
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.window:window:1.4.0")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
    androidTestImplementation("androidx.window:window-testing:1.4.0")
    androidTestImplementation(platform("androidx.compose:compose-bom:2025.05.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
}
