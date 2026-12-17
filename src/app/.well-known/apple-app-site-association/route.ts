import { APP_PATHS, appleAppId } from "@/lib/app-links";

// Read per request: the Team ID is set on the deployment, and a file baked
// at build time would keep serving a 404 after it is added.
export const dynamic = "force-dynamic";

/**
 * iOS universal links. Apple fetches this from `www` (no redirects, no
 * extension, JSON) when the app is installed and caches it, so a change can
 * take a day or a reinstall to reach a phone.
 *
 * Both formats: `components` for iOS 13+, `appID` + `paths` for older iOS,
 * which ignores the keys it doesn't know.
 */
export function GET() {
  const appId = appleAppId();
  if (!appId) return new Response("Not found", { status: 404 });

  return Response.json({
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [appId],
          components: APP_PATHS.map((path) => ({ "/": path })),
          appID: appId,
          paths: APP_PATHS,
        },
      ],
    },
  });
}
