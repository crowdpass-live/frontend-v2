/**
 * The files that let links to this site open the CrowdPass app (iOS
 * universal links, Android app links), served from `/.well-known/`.
 *
 * Which paths open the app is decided in two places that must agree: here,
 * and in the app (`crowdpass_mobile`: `src/lib/linking.js` routes them,
 * `app.json` claims them on Android). A path left out stays in the browser,
 * so never claim one the app can't show.
 *
 * The signing identities come from the environment, not the code: they
 * belong to whoever holds the Apple team and the Play signing key, and
 * nothing here should change when those do. While one is unset its file is
 * a 404, which leaves links in the browser exactly as they are today.
 */

/** iOS bundle id. Double z on purpose: `com.crowdpass.app` belongs to another Apple team. */
export const IOS_BUNDLE_ID = "com.crowdpazz.app";
/** Android package. */
export const ANDROID_PACKAGE = "com.crowdpass.app";

/** Web paths the app opens. `*` matches the rest of the path. */
export const APP_PATHS = ["/events", "/events/*", "/tickets/*", "/r/*"];

/** `APPLE_TEAM_ID`: the 10-character Apple Developer Team ID. */
export function appleAppId(): string | null {
  const team = process.env.APPLE_TEAM_ID?.trim();
  return team && /^[A-Z0-9]{10}$/.test(team) ? `${team}.${IOS_BUNDLE_ID}` : null;
}

/**
 * `ANDROID_SHA256_CERT_FINGERPRINTS`: comma-separated SHA-256 fingerprints
 * (`AB:CD:…`, 32 bytes) of every key the installed app can be signed with:
 * Google Play's app signing key for Play installs, and the EAS upload key for
 * sideloaded builds.
 */
export function androidFingerprints(): string[] {
  return (process.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
}
