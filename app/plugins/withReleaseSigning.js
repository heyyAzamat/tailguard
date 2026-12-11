// Sign release builds with our own upload key instead of the RN debug keystore.
// Credentials live OUTSIDE the repo, in a properties file:
//   TAILGUARD_SIGNING_PROPS=<path>  or  ~/.tailguard-signing/signing.properties
// with TAILGUARD_STORE_FILE / TAILGUARD_STORE_PASSWORD / TAILGUARD_KEY_ALIAS / TAILGUARD_KEY_PASSWORD.
// If the file is missing (e.g. a fresh clone), release falls back to the debug key so it still builds.
// Re-applied on every `expo prebuild`, so `--clean` keeps it.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// tailguard:release-signing';

const LOADER = `
${MARKER}
def tgSigningFile = file(System.getenv('TAILGUARD_SIGNING_PROPS') ?: "\${System.getProperty('user.home')}/.tailguard-signing/signing.properties")
def tgSigning = new Properties()
if (tgSigningFile.exists()) { tgSigningFile.withInputStream { tgSigning.load(it) } }
`;

const RELEASE_CONFIG = `
        release {
            if (tgSigning['TAILGUARD_STORE_FILE']) {
                storeFile file(tgSigning['TAILGUARD_STORE_FILE'])
                storePassword tgSigning['TAILGUARD_STORE_PASSWORD']
                keyAlias tgSigning['TAILGUARD_KEY_ALIAS']
                keyPassword tgSigning['TAILGUARD_KEY_PASSWORD']
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;

    // 1. Load the properties file before the android {} block.
    src = src.replace(/^android\s*\{/m, (m) => LOADER + '\n' + m);

    // 2. Add a release signing config next to the debug one.
    src = src.replace(/(signingConfigs\s*\{\s*\n\s*debug\s*\{[\s\S]*?\n\s*\})/, (m) => m + RELEASE_CONFIG);

    // 3. Point the release build type at it (debug key only as fallback).
    src = src.replace(
      /(release\s*\{\s*\n(?:\s*\/\/.*\n)*)\s*signingConfig signingConfigs\.debug/,
      (_m, head) => `${head}            signingConfig tgSigning['TAILGUARD_STORE_FILE'] ? signingConfigs.release : signingConfigs.debug`,
    );

    if (!src.includes(MARKER) || !src.includes("signingConfigs.release : signingConfigs.debug") || !src.includes("storeFile file(tgSigning")) {
      throw new Error('withReleaseSigning: build.gradle layout not recognised');
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
