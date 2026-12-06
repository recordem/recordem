import { afterEach, describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { healthz } from "./health";

const app = new Hono().get("/healthz", healthz);
const saved = process.env.BUILD_SHA;
afterEach(() => { if (saved === undefined) delete process.env.BUILD_SHA; else process.env.BUILD_SHA = saved; });

describe("GET /healthz", () => {
  it("says which build is running", async () => {
    process.env.BUILD_SHA = "abc12345";
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: "abc12345" });
  });

  it("is dev when the image wasn't built by the deploy", async () => {
    delete process.env.BUILD_SHA;
    expect((await (await app.request("/healthz")).json()).version).toBe("dev");
  });
});
