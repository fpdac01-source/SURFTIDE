plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// La web app (index.html, app.js, styles.css...) vive en la raíz del repo.
// Se copia en los assets del APK en cada build para no duplicar código.
val webRoot = rootProject.projectDir.parentFile
val generatedWebAssets = layout.buildDirectory.dir("generated/webassets")

val copyWebApp by tasks.registering(Copy::class) {
    from(webRoot) {
        include("index.html", "app.js", "styles.css", "manifest.json", "icons/**", "img/**")
    }
    into(generatedWebAssets.map { it.dir("www") })
}

android {
    namespace = "com.surftide.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.surftide.app"
        minSdk = 24
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }

    signingConfigs {
        // Clave de depuración fija incluida en el repo: así cada APK nuevo se
        // instala encima del anterior sin tener que desinstalar.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
        // Firma de release opcional, a partir de secretos de GitHub.
        val ksPath = System.getenv("SURFTIDE_KEYSTORE")
        if (ksPath != null && file(ksPath).exists()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("SURFTIDE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SURFTIDE_KEY_ALIAS")
                keyPassword = System.getenv("SURFTIDE_KEY_PASSWORD")
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    sourceSets {
        getByName("main").assets.srcDir(generatedWebAssets)
    }

    compileOptions {
        // java.time en Android 7 (API 24-25)
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.named("preBuild") { dependsOn(copyWebApp) }

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
}
