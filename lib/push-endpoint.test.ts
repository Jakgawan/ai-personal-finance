import { describe, it, expect } from "vitest"
import { isAllowedPushEndpoint } from "./push-endpoint"

describe("isAllowedPushEndpoint", () => {
  it("allows known push services", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true)
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QabC")).toBe(true)
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true)
    expect(isAllowedPushEndpoint("https://db5p.notify.windows.com/?token=abc")).toBe(true)
    expect(isAllowedPushEndpoint("https://android.googleapis.com/gcm/send/abc")).toBe(true)
  })

  it("rejects http", () => {
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false)
  })

  it("rejects other hosts and look-alikes", () => {
    expect(isAllowedPushEndpoint("https://evil.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://evilfcm.googleapis.com.example/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://notfcm.googleapis.com/x")).toBe(false)
  })

  it("rejects credentials in URL", () => {
    expect(isAllowedPushEndpoint("https://user@fcm.googleapis.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://evil.com@fcm.googleapis.com/x")).toBe(false)
  })

  it("rejects ip addresses and invalid urls", () => {
    expect(isAllowedPushEndpoint("https://127.0.0.1/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://[::1]/x")).toBe(false)
    expect(isAllowedPushEndpoint("not a url")).toBe(false)
    expect(isAllowedPushEndpoint("")).toBe(false)
  })
})
