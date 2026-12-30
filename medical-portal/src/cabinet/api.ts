// The only file in the portal that talks to a network, and only to the
// portal's own server (the page's CSP allows no other address). What goes
// through here is described in crypto.ts; scripts/check-dist.mjs verifies that
// no other part of the page can send anything.

export type Refused = "wrong" | "taken" | "too_many" | "signed_out" | "changed" | "too_large" | "offline" | "server";

export class ApiError extends Error {
  code: Refused;
  data: Record<string, unknown>;
  constructor(code: Refused, data: Record<string, unknown> = {}) {
    super(code);
    this.code = code;
    this.data = data;
  }
}
const KNOWN: readonly string[] = ["wrong", "taken", "too_many", "signed_out", "changed", "too_large"];

/** Longest wait for an answer; after that the request counts as offline and is repeated later. */
const PATIENCE = 30_000;

/** `account` names the cabinet this page has open; the server refuses if the browser is now signed in to another. */
export async function call(path: string, body?: object, account = "1"): Promise<Record<string, unknown>> {
  let res: Response;
  let data: Record<string, unknown>;
  try {
    res = await fetch(`/api/${path}`, {
      method: body ? "POST" : "GET",
      ...(body && { body: JSON.stringify(body) }),
      headers: { "X-Cabinet": account, ...(body && { "Content-Type": "application/json" }) },
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(PATIENCE),
    });
    // Anything but JSON isn't our server: a Wi-Fi sign-in page, a proxy.
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError("offline");
  }
  if (res.ok) return data;
  const code = String(data.error);
  throw new ApiError(KNOWN.includes(code) ? (code as Refused) : "server", data);
}
