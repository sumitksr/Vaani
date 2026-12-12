import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, credentialsMatch, SESSION_SECONDS, sessionTokenValid } from "../src/lib/admin/auth";
import { LOGIN_LIMIT, loginBlocked, recordLogin } from "../src/lib/admin/login-limit";
import { createPgliteDb } from "../src/lib/db/client";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAIL", "boss@example.test");
  vi.stubEnv("ADMIN_PASSWORD", "Correct@horse");
  vi.stubEnv("TOOL_API_KEY", "random-server-secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("admin login", () => {
  it("accepts only the right email and password", () => {
    expect(credentialsMatch("boss@example.test", "Correct@horse")).toBe(true);
    expect(credentialsMatch(" Boss@Example.test ", "Correct@horse")).toBe(true);
    expect(credentialsMatch("boss@example.test", "correct@horse")).toBe(false);
    expect(credentialsMatch("other@example.test", "Correct@horse")).toBe(false);
  });

  it.each(["ADMIN_EMAIL", "ADMIN_PASSWORD", "TOOL_API_KEY"])("lets nobody in when %s is missing", (name) => {
    const token = createSessionToken();
    vi.stubEnv(name, "");
    expect(credentialsMatch("", "")).toBe(false);
    expect(credentialsMatch("boss@example.test", "Correct@horse")).toBe(false);
    expect(sessionTokenValid(token)).toBe(false);
  });

  it("accepts its own session until it expires", () => {
    const now = Date.now();
    const token = createSessionToken(now);
    expect(sessionTokenValid(token, now)).toBe(true);
    expect(sessionTokenValid(token, now + SESSION_SECONDS * 1000 + 1)).toBe(false);
  });

  it("rejects forged, extended or malformed sessions", () => {
    const [expires, mac] = createSessionToken().split(".");
    expect(sessionTokenValid(`${Number(expires) + 1}.${mac}`)).toBe(false);
    expect(sessionTokenValid(`${expires}.${"0".repeat(64)}`)).toBe(false);
    for (const bad of [undefined, null, "", "x", `${expires}.`, `${expires}.${mac}00`]) expect(sessionTokenValid(bad)).toBe(false);
  });

  it("signs everyone out when the password changes", () => {
    const token = createSessionToken();
    vi.stubEnv("ADMIN_PASSWORD", "Another@one");
    expect(sessionTokenValid(token)).toBe(false);
  });

  it("blocks one address after too many wrong attempts, then lets it try again later", async () => {
    const db = await createPgliteDb();
    for (let i = 0; i < LOGIN_LIMIT.attempts; i++) {
      expect(await loginBlocked(db, "1.1.1.1")).toBe(false);
      await recordLogin(db, "1.1.1.1", false);
    }
    expect(await loginBlocked(db, "1.1.1.1")).toBe(true);
    expect(await loginBlocked(db, "2.2.2.2")).toBe(false);
    expect(await loginBlocked(db, "1.1.1.1", Date.now() + (LOGIN_LIMIT.minutes + 1) * 60_000)).toBe(false);
  });
});
