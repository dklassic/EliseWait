pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); mavenCentral() }
}
check(System.getenv("GITHUB_ACTIONS") != "true" && System.getenv("CI") in listOf(null, "", "false", "0")) {
    "EliseWait app builds and releases run locally only. See docs/native-release.md."
}
rootProject.name = "EliseWait"
include(":app", ":core")
