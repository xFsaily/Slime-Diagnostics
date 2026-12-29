// Desktop build without the Android SDK. SolarXR is maintained in this tree.
// Usage: gradlew -c settings.core.gradle.kts :server:desktop:shadowJar

rootProject.name = "SlimeVR Server"

pluginManagement {
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }

    val kotlinVersion: String by settings
    val spotlessVersion: String by settings
    val shadowJarVersion: String by settings
    val buildconfigVersion: String by settings
    plugins {
        kotlin("plugin.serialization") version kotlinVersion
        kotlin("jvm") version kotlinVersion
        id("com.diffplug.spotless") version spotlessVersion
        id("com.gradleup.shadow") version shadowJarVersion
        id("com.github.gmazzo.buildconfig") version buildconfigVersion
    }
}

include(":solarxr-protocol")
project(":solarxr-protocol").projectDir = File("solarxr-protocol/protocol/java")

include(":server")
project(":server").projectDir = File("server")
include(":server:core")
include(":server:desktop")
