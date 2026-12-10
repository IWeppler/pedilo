const fs = require("node:fs/promises");
const path = require("node:path");
const { withDangerousMod } = require("@expo/config-plugins");

const rules = `\n# WorkManager/Room instantiate these classes reflectively. Keep their constructors in R8 release builds.\n-keep class * extends androidx.room.RoomDatabase { <init>(); }\n-keep class * extends androidx.work.InputMerger { <init>(); }\n`;

/** Preserve constructors required by WorkManager 2.9 / Room 2.5 under SDK 58 release minification. */
module.exports = function withAndroidWorkManagerR8Fix(config) {
  return withDangerousMod(config, ["android", async (config) => {
    const proguardPath = path.join(config.modRequest.platformProjectRoot, "app", "proguard-rules.pro");
    let existing = "";
    try {
      existing = await fs.readFile(proguardPath, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    if (!existing.includes("androidx.room.RoomDatabase { <init>(); }")) {
      await fs.mkdir(path.dirname(proguardPath), { recursive: true });
      await fs.writeFile(proguardPath, `${existing.trimEnd()}${rules}`, "utf8");
    }

    return config;
  }]);
};
