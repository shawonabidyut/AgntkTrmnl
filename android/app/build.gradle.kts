import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The terminal UI is a web app (../../web-terminal). Its production build is copied
// into the APK's assets under web/.
val webDist = rootProject.file("../web-terminal/dist")
val webAssetsDir = layout.buildDirectory.dir("generated/webassets")

val syncWebAssets by tasks.registering(Sync::class) {
    from(webDist)
    into(webAssetsDir.map { it.dir("web") })
    doFirst {
        check(webDist.resolve("index.html").exists()) {
            "web-terminal is not built. Run:  cd web-terminal && npm ci && npm run build"
        }
    }
}

// Fetched, not in the repo: proot (without it Ubuntu doesn't start) and ble.sh (without it the
// shell has no suggestions — an APK without them built fine and nobody noticed).
val checkFetched by tasks.registering {
    val fetched = mapOf(
        file("src/main/jniLibs/arm64-v8a/libproot.so") to "scripts/fetch-proot.sh",
        file("src/main/assets/blesh.pack") to "scripts/fetch-blesh.sh",
    )
    doLast {
        for ((f, script) in fetched) check(f.exists()) { "${f.name} is missing. Run:  $script" }
    }
}

android {
    namespace = "com.sabidyut.agyterm"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "com.sabidyut.agyterm"
        minSdk = 26
        // targetSdk 28 on purpose: Android 10+ forbids apps targeting API 29+ from
        // executing files they downloaded into their own data directory, which is
        // exactly what running Ubuntu (proot) needs. Termux does the same. The app
        // is installed directly (not from Play Store), so this is allowed.
        //noinspection ExpiredTargetSdkVersion
        targetSdk = 28
        versionCode = 91
        versionName = "1.0.6"

        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
        externalNativeBuild {
            cmake {
                cFlags += listOf("-std=c11", "-Wall", "-Wextra", "-Werror", "-Os")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    sourceSets["main"].assets.srcDir(webAssetsDir)

    signingConfigs {
        // The key isn't in the repo: whoever has it can make updates the phones accept. Its
        // place and passwords come from ~/.config/agntktrmnl/keystore.properties, or from the
        // file KEYSTORE_PROPERTIES names (CI writes one from its secrets). Without it a build
        // is signed with this computer's own debug key: fine for trying things out, but it
        // doesn't install over a released AgntkTrmnl.
        val props = File(System.getenv("KEYSTORE_PROPERTIES") ?: "${System.getProperty("user.home")}/.config/agntktrmnl/keystore.properties")
        if (props.exists()) create("agntktrmnl") {
            val p = Properties().apply { props.inputStream().use { load(it) } }
            storeFile = file(p.getProperty("storeFile"))
            storePassword = p.getProperty("storePassword")
            keyAlias = p.getProperty("keyAlias")
            keyPassword = p.getProperty("keyPassword")
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.findByName("agntktrmnl") ?: signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("agntktrmnl") ?: signingConfigs.getByName("debug")
        }
    }

    packaging {
        // proot & friends must exist as real files in nativeLibraryDir to be executed.
        jniLibs.useLegacyPackaging = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    lint {
        disable += listOf("ExpiredTargetSdkVersion", "OldTargetApi")
        checkReleaseBuilds = false
        abortOnError = false
    }
}

tasks.named("preBuild") { dependsOn(syncWebAssets, checkFetched) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.browser:browser:1.8.0")
    implementation("org.apache.commons:commons-compress:1.27.1")
}
