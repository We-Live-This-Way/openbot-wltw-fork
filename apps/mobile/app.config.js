const { existsSync } = require("node:fs");
const { join } = require("node:path");

// Android notifications come through Firebase Cloud Messaging, which needs the Firebase file of the
// app. The file is optional, so the app builds before the Firebase project exists, and such a build
// gets no notifications on Android. The file has public identifiers only; the account service has the
// key that sends.
const GOOGLE_SERVICES_FILE = "./google-services.json";

// WLTW fork (We-Live-This-Way/openbot-wltw-fork): a sideloaded Android build with a token meter.
// It installs beside the official OpenBot app, so it has its own application id and name. Its
// Firebase file would be for the official id, so the fork leaves it out (no push notifications),
// and it never takes over-the-air updates from the official update server, which would replace the
// fork's JavaScript with the official one.
const WLTW_FORK = process.env.OPENBOT_WLTW_FORK !== "0";
const WLTW_ANDROID_PACKAGE = "com.welivethisway.openbot";
const WLTW_VERSION_CODE = 2;

/** @param {{ config: import('expo/config').ExpoConfig }} context */
module.exports = ({ config }) => {
  if (WLTW_FORK) {
    return {
      ...config,
      name: "OpenBot (WLTW)",
      android: { ...config.android, package: WLTW_ANDROID_PACKAGE, versionCode: WLTW_VERSION_CODE },
      updates: { enabled: false, checkAutomatically: "NEVER" },
    };
  }
  return existsSync(join(__dirname, GOOGLE_SERVICES_FILE))
    ? { ...config, android: { ...config.android, googleServicesFile: GOOGLE_SERVICES_FILE } }
    : config;
};
