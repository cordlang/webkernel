import { test, expect } from "bun:test";
import { createHttpClient } from "../web/net/http.js";

test("HTTP capability pins origins and methods and copies bounded responses", async () => {
  let observed;
  const client = createHttpClient(
    {
      origins: ["https://api.example.test"],
      methods: ["GET", "POST"],
      maxResponseBytes: 8,
    },
    async (url, init) => {
      observed = { url: String(url), init };
      return new Response(Uint8Array.of(65, 66), {
        status: 201,
        headers: { "content-type": "application/octet-stream" },
      });
    },
  );
  const result = await client.request("https://api.example.test/items#ignored");
  expect(result.status).toBe(201);
  expect([...result.body]).toEqual([65, 66]);
  expect(observed.url).toBe("https://api.example.test/items");
  expect(observed.init.credentials).toBe("omit");
  expect(observed.init.redirect).toBe("error");
  await expect(client.request("https://other.example.test/")).rejects.toThrow(
    "EACCES",
  );
  await expect(
    client.request("https://api.example.test/", { method: "TRACE" }),
  ).rejects.toThrow("EACCES");
  client.close();
  await expect(client.request("https://api.example.test/")).rejects.toThrow(
    "ECANCELED",
  );
});

test("HTTP request and response budgets fail before exposing oversized data", async () => {
  const client = createHttpClient(
    {
      origins: ["https://api.example.test"],
      maxRequestBytes: 2,
      maxResponseBytes: 2,
    },
    async () => new Response(Uint8Array.of(1, 2, 3)),
  );
  await expect(
    client.request("https://api.example.test/", {
      method: "POST",
      body: "abc",
    }),
  ).rejects.toThrow("EFBIG");
  await expect(client.request("https://api.example.test/")).rejects.toThrow(
    "EFBIG",
  );
  expect(client.stats().active).toBe(0);
});

test("HTTP concurrency and revocation release pending network work", async () => {
  const client = createHttpClient(
    { origins: ["https://api.example.test"], concurrency: 1, timeout: 1000 },
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(init.signal.reason),
          { once: true },
        );
      }),
  );
  const pending = client.request("https://api.example.test/slow");
  await Promise.resolve();
  await expect(
    client.request("https://api.example.test/another"),
  ).rejects.toThrow("EAGAIN");
  client.close();
  await expect(pending).rejects.toThrow("ECANCELED");
  expect(client.stats().active).toBe(0);
});

test("HTTP policy rejects invalid origins and unsafe methods", () => {
  expect(() =>
    createHttpClient({ origins: ["https://user:pass@example.test"] }),
  ).toThrow("EINVAL");
  expect(() =>
    createHttpClient({ origins: ["https://api.example.test/path"] }),
  ).toThrow("EINVAL");
  expect(() =>
    createHttpClient({
      origins: ["https://api.example.test"],
      methods: ["CONNECT"],
    }),
  ).toThrow("EINVAL");
});
