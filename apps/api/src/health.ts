import type { Context } from "hono";

// GET /healthz. `version` is the commit the image was built from (BUILD_SHA, a build arg deploy.yml sets to the image
// tag): the recorder's release waits for production to report it before publishing an app that needs this API.
export const healthz = (c: Context) => c.json({ status: "ok", version: process.env.BUILD_SHA || "dev" });
