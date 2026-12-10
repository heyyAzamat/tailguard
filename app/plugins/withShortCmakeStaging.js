// Windows MAX_PATH workaround: keep CMake intermediates in a short folder.
// Re-applied on every `expo prebuild`, so `--clean` no longer loses it.
// No-op off Windows (CI / EAS builders have no path-length limit).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// tailguard:short-cmake-staging';

module.exports = function withShortCmakeStaging(config, dir = 'C:/cx') {
  return withAppBuildGradle(config, (cfg) => {
    if (process.platform !== 'win32') return cfg;
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    const line = `    ${MARKER}\n    externalNativeBuild { cmake { buildStagingDirectory = file("${dir}") } }\n`;
    src = src.replace(/^android\s*\{\s*\n/m, (m) => m + line);
    if (!src.includes(MARKER)) throw new Error('withShortCmakeStaging: android {} block not found');
    cfg.modResults.contents = src;
    return cfg;
  });
};
