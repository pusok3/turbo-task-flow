const { withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

/**
 * Wires the release build type to Turbo Task Flow's own signing key.
 * Credentials are read from the release environment only (never committed),
 * while debug builds keep using the generated debug keystore.
 */
function withReleaseSigning(config) {
  config = withGradleProperties(config, (configMod) => {
    // Keep release builds predictable across Android Gradle Plugin upgrades.
    const entries = configMod.modResults;
    const index = entries.findIndex(
      (entry) => entry.type === 'property' && entry.key === 'android.enableMinifyInReleaseBuilds',
    );
    if (index >= 0) entries[index].value = 'false';
    else {
      entries.push({
        type: 'property',
        key: 'android.enableMinifyInReleaseBuilds',
        value: 'false',
      });
    }
    return configMod;
  });

  return withAppBuildGradle(config, (configMod) => {
    if (configMod.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning expects the Groovy app build.gradle.');
    }
    let contents = configMod.modResults.contents;

    if (!contents.includes('// TURBO_TASK_FLOW_RELEASE_SIGNING')) {
      contents = contents.replace(
        /    signingConfigs \{\n        debug \{[\s\S]*?\n        \}\n    \}/,
        (match) => `${match.slice(0, -6)}
        release {
            // TURBO_TASK_FLOW_RELEASE_SIGNING
            def releaseStoreFile = System.getenv("RELEASE_STORE_FILE") ?: project.findProperty("RELEASE_STORE_FILE")
            if (releaseStoreFile != null) {
                storeFile file(releaseStoreFile)
                storePassword System.getenv("RELEASE_STORE_PASSWORD") ?: project.findProperty("RELEASE_STORE_PASSWORD")
                keyAlias System.getenv("RELEASE_KEY_ALIAS") ?: project.findProperty("RELEASE_KEY_ALIAS")
                keyPassword System.getenv("RELEASE_KEY_PASSWORD") ?: project.findProperty("RELEASE_KEY_PASSWORD")
            }
        }
    }`,
      );
    }

    contents = contents.replace(
      /(release \{\n            \/\/ Caution! In production, you need to generate your own keystore file\.\n            \/\/ see https:\/\/reactnative\.dev\/docs\/signed-apk-android\.\n            )signingConfig signingConfigs\.debug/,
      '$1signingConfig signingConfigs.release',
    );

    configMod.modResults.contents = contents;
    return configMod;
  });
}

module.exports = withReleaseSigning;
