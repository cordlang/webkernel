import type { Bytes, HttpClient, HttpPolicy, HttpRequest } from "../types.js";

const defaultMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
const encode = (body: string | Uint8Array, max: number): Bytes => {
  if (typeof body === "string") {
    if (body.length > max) throw Error("EFBIG");
    const bytes = new TextEncoder().encode(body);
    if (bytes.length > max) throw Error("EFBIG");
    return bytes;
  }
  if (!(body instanceof Uint8Array) || !(body.buffer instanceof ArrayBuffer))
    throw Error("EINVAL");
  if (body.byteLength > max) throw Error("EFBIG");
  return new Uint8Array(body);
};
function validateHeaders(headers: Headers) {
  let count = 0,
    bytes = 0;
  headers.forEach((value, name) => {
    count++;
    bytes += name.length + value.length;
  });
  if (count > 64 || bytes > 32768) throw Error("EFBIG");
}

export function createHttpClient(
  policy: HttpPolicy,
  fetcher: typeof fetch = globalThis.fetch,
): HttpClient {
  if (
    !Array.isArray(policy.origins) ||
    !policy.origins.length ||
    policy.origins.length > 128
  )
    throw Error("EINVAL");
  const origins = new Set<string>();
  for (const value of policy.origins) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw Error("EINVAL");
    }
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.origin !== value ||
      url.username ||
      url.password
    )
      throw Error("EINVAL");
    origins.add(url.origin);
  }
  const requestedMethods = policy.methods ?? defaultMethods;
  if (
    !Array.isArray(requestedMethods) ||
    requestedMethods.some((method) => typeof method !== "string")
  )
    throw Error("EINVAL");
  const methods = new Set(
    requestedMethods.map((method) => method.toUpperCase()),
  );
  if (
    methods.size < 1 ||
    methods.size > defaultMethods.length ||
    [...methods].some((method) => !defaultMethods.includes(method))
  )
    throw Error("EINVAL");
  const maxRequestBytes = policy.maxRequestBytes ?? 1048576;
  const maxResponseBytes = policy.maxResponseBytes ?? 4194304;
  const timeout = policy.timeout ?? 15000;
  const concurrency = policy.concurrency ?? 4;
  if (
    !Number.isInteger(maxRequestBytes) ||
    maxRequestBytes < 0 ||
    maxRequestBytes > 16777216 ||
    !Number.isInteger(maxResponseBytes) ||
    maxResponseBytes < 0 ||
    maxResponseBytes > 67108864 ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 60000 ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 32
  )
    throw Error("EINVAL");
  const fixedHeaders = new Headers(policy.headers);
  validateHeaders(fixedHeaders);
  if (
    fixedHeaders.has("cookie") ||
    fixedHeaders.has("host") ||
    fixedHeaders.has("origin") ||
    fixedHeaders.has("content-length")
  )
    throw Error("EINVAL");
  const active = new Set<AbortController>();
  let closed = false;
  return Object.freeze({
    async request(urlInput: string, options: HttpRequest = {}) {
      if (closed) throw Error("ECANCELED");
      if (active.size >= concurrency) throw Error("EAGAIN");
      let url: URL;
      try {
        url = new URL(urlInput);
      } catch {
        throw Error("EINVAL");
      }
      if (urlInput.length > 8192) throw Error("EFBIG");
      if (
        !origins.has(url.origin) ||
        (url.protocol !== "https:" && url.protocol !== "http:") ||
        url.username ||
        url.password
      )
        throw Error("EACCES");
      url.hash = "";
      if (options.method !== undefined && typeof options.method !== "string")
        throw Error("EINVAL");
      const method = (options.method ?? "GET").toUpperCase();
      if (!methods.has(method)) throw Error("EACCES");
      if (options.signal && !(options.signal instanceof AbortSignal))
        throw Error("EINVAL");
      const body =
        options.body === undefined
          ? undefined
          : encode(options.body, maxRequestBytes);
      if ((method === "GET" || method === "HEAD") && body?.length)
        throw Error("EINVAL");
      const headers = new Headers(options.headers);
      validateHeaders(headers);
      if (
        headers.has("cookie") ||
        headers.has("host") ||
        headers.has("origin") ||
        headers.has("content-length")
      )
        throw Error("EINVAL");
      for (const [name, value] of fixedHeaders) headers.set(name, value);
      const controller = new AbortController();
      active.add(controller);
      const signal = options.signal
        ? AbortSignal.any([controller.signal, options.signal])
        : controller.signal;
      const timer = setTimeout(
        () => controller.abort(Error("ETIMEDOUT")),
        timeout,
      );
      try {
        const response = await fetcher(url, {
          method,
          headers,
          body: body?.length ? (body as BodyInit) : undefined,
          signal,
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
        });
        const declared = Number(response.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > maxResponseBytes) {
          await response.body?.cancel();
          throw Error("EFBIG");
        }
        const chunks: Bytes[] = [];
        let total = 0;
        if (response.body) {
          const reader = response.body.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              total += value.byteLength;
              if (total > maxResponseBytes) {
                await reader.cancel();
                throw Error("EFBIG");
              }
              chunks.push(new Uint8Array(value));
            }
          } finally {
            reader.releaseLock();
          }
        }
        const data = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          data.set(chunk, offset);
          offset += chunk.length;
        }
        return {
          status: response.status,
          statusText: response.statusText,
          headers: [...response.headers.entries()],
          body: data,
        };
      } catch (error) {
        if (
          controller.signal.aborted &&
          controller.signal.reason instanceof Error
        )
          throw controller.signal.reason;
        throw error;
      } finally {
        clearTimeout(timer);
        active.delete(controller);
      }
    },
    stats() {
      return { active: active.size, concurrency };
    },
    close() {
      if (closed) return;
      closed = true;
      for (const controller of active) controller.abort(Error("ECANCELED"));
    },
  });
}
