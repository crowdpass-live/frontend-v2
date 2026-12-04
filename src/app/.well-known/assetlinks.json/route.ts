import { ANDROID_PACKAGE, androidFingerprints } from "@/lib/app-links";

// Read per request, like apple-app-site-association: the fingerprints are
// set on the deployment.
export const dynamic = "force-dynamic";

/**
 * Android app links. Android checks this at install (`autoVerify`) for the
 * host the app claims, so the fingerprints must cover every key an
 * installed copy can be signed with.
 *
 * Which paths open the app is set in the app's manifest, not here.
 */
export function GET() {
  const fingerprints = androidFingerprints();
  if (fingerprints.length === 0) return new Response("Not found", { status: 404 });

  return Response.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ]);
}
