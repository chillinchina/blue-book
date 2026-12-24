import { afterEach, describe, expect, it } from "vitest";
import { isSameOriginWrite } from "../../apps/server/src/app";
import { config } from "../../apps/server/src/config";

type GuardRequest = Parameters<typeof isSameOriginWrite>[0];

function request(method: string, headers: GuardRequest["headers"]): GuardRequest {
  return { method, headers };
}

const originalPublicUrl = config.publicUrl;

afterEach(() => {
  config.publicUrl = originalPublicUrl;
});

describe("isSameOriginWrite", () => {
  it("allows reads and requests without an Origin header", () => {
    expect(isSameOriginWrite(request("GET", { origin: "https://evil.example" }))).toBe(true);
    expect(isSameOriginWrite(request("POST", {}))).toBe(true);
  });

  it("allows a matching Origin and Host", () => {
    expect(
      isSameOriginWrite(request("POST", { origin: "https://bluebook.example", host: "bluebook.example" })),
    ).toBe(true);
  });

  it("allows preview-proxy writes when Sec-Fetch-Site is same-origin", () => {
    // The preview proxy rewrites Host to localhost while the browser keeps the public Origin.
    expect(
      isSameOriginWrite(
        request("POST", {
          origin: "https://pv-chat.agent37.freebuff.site",
          host: "localhost:3000",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).toBe(true);
  });

  it("still blocks cross-site Origin headers with or without Sec-Fetch-Site", () => {
    expect(isSameOriginWrite(request("POST", { origin: "https://evil.example", host: "bluebook.example" }))).toBe(false);
    expect(
      isSameOriginWrite(
        request("POST", {
          origin: "https://evil.example",
          host: "bluebook.example",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toBe(false);
    expect(
      isSameOriginWrite(
        request("POST", {
          origin: "https://sub.bluebook.example",
          host: "bluebook.example",
          "sec-fetch-site": "same-site",
        }),
      ),
    ).toBe(false);
    expect(isSameOriginWrite(request("POST", { origin: "null", host: "bluebook.example" }))).toBe(false);
  });

  it("allows a matching X-Forwarded-Host", () => {
    expect(
      isSameOriginWrite(
        request("POST", {
          origin: "https://preview.example",
          host: "localhost:3000",
          "x-forwarded-host": "preview.example, internal.local",
        }),
      ),
    ).toBe(true);
  });

  it("allows the configured PUBLIC_URL origin", () => {
    config.publicUrl = "https://bluebook.example";
    expect(isSameOriginWrite(request("POST", { origin: "https://bluebook.example", host: "localhost:3000" }))).toBe(
      true,
    );
  });
});
