import { model, touchStepMs } from "../oauth2/model.ts";
import { hashSecret } from "../utils/secret-hash.ts";

// SQL backends return datetime columns as ISO strings, but
// @node-oauth/oauth2-server requires Date instances.
const iso = "2030-01-01T00:00:00.000Z";

function modelWith(record: Record<string, unknown>) {
  const one = async () => ({ success: true, value: record });
  return model(
    {
      apps: {},
      appAuths: { byCode: one },
      sessions: { byAccessTokenHash: one, byRefreshTokenHash: one },
    } as unknown as Parameters<typeof model>[0],
    86_400_000,
  );
}

describe("OAuth2 model with ISO string dates", () => {
  it("returns expiresAt as a Date from getAuthorizationCode", async () => {
    const code = await modelWith({
      userId: "u",
      appId: "a",
      authorizationCode: "c",
      expiresAt: iso,
    }).getAuthorizationCode("c");
    expect(code).toMatchObject({ expiresAt: new Date(iso) });
  });

  it("returns accessTokenExpiresAt as a Date from getAccessToken", async () => {
    const token = await modelWith({
      userId: "u",
      appId: "a",
      accessTokenHash: "h",
      accessTokenExpiresAt: iso,
    }).getAccessToken("t");
    expect(token).toMatchObject({ accessTokenExpiresAt: new Date(iso) });
  });

  it("returns refreshTokenExpiresAt as a Date from getRefreshToken", async () => {
    const token = await modelWith({
      userId: "u",
      appId: "a",
      refreshTokenHash: "h",
      refreshTokenExpiresAt: iso,
    }).getRefreshToken("r");
    expect(token).toMatchObject({ refreshTokenExpiresAt: new Date(iso) });
  });
});

describe("app logins slide", () => {
  const idle = 30 * 86_400_000;
  const step = touchStepMs(idle);

  function modelOf(record: Record<string, unknown>) {
    const updates: unknown[] = [];
    const one = async () => ({ success: true, value: record });
    const m = model(
      {
        apps: {},
        appAuths: {},
        sessions: {
          byAccessTokenHash: one,
          update: async (doc: unknown) => {
            updates.push(doc);
            return { success: true, value: undefined };
          },
        },
      } as unknown as Parameters<typeof model>[0],
      idle,
    );
    return { m, updates };
  }

  const login = (endsIn: number, extra: Record<string, unknown> = {}) => ({
    id: "s",
    userId: "u",
    appId: "a",
    accessTokenExpiresAt: new Date(Date.now() + endsIn),
    ...extra,
  });

  it("a use once due ends it a full idle time from now, written", async () => {
    const { m, updates } = modelOf(login(idle - step - 1000));
    const before = Date.now();
    const token = (await m.getAccessToken("t")) as {
      accessTokenExpiresAt: Date;
    };
    const ends = token.accessTokenExpiresAt.getTime();
    expect(ends).toBeGreaterThanOrEqual(before + idle);
    expect(updates).toEqual([
      { id: "s", userId: "u", accessTokenExpiresAt: new Date(ends) },
    ]);
  });

  it("a use before it's due writes nothing", async () => {
    const { m, updates } = modelOf(login(idle - step + 60_000));
    await m.getAccessToken("t");
    expect(updates).toEqual([]);
  });

  it("an ended login stays ended", async () => {
    const { m, updates } = modelOf(login(-1000));
    const token = (await m.getAccessToken("t")) as {
      accessTokenExpiresAt: Date;
    };
    expect(token.accessTokenExpiresAt.getTime()).toBeLessThan(Date.now());
    expect(updates).toEqual([]);
  });

  it("a tool's app token never slides", async () => {
    const { m, updates } = modelOf(
      login(60_000, { toolGrantId: "g", readOnly: true }),
    );
    await m.getAccessToken("t");
    expect(updates).toEqual([]);
  });

  it("is looked up by the token's hash", async () => {
    const asked: unknown[] = [];
    const m = model(
      {
        apps: {},
        appAuths: {},
        sessions: {
          byAccessTokenHash: async (h: string) => {
            asked.push(h);
            return { success: true, value: null };
          },
        },
      } as unknown as Parameters<typeof model>[0],
      idle,
    );
    expect(await m.getAccessToken("secret")).toBe(false);
    expect(asked).toEqual([hashSecret("secret")]);
  });
});
