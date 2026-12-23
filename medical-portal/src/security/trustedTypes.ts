// Trusted Types policy for the built page, whose CSP says
// `require-trusted-types-for 'script'; trusted-types default`.
//
// With that CSP, assigning a plain string to a DOM injection sink (innerHTML,
// script src, new Worker(url)…) throws unless a policy converts it. The only
// conversions this app needs are the blob: URLs of its own inline workers and
// the fixed name of the offline worker, so that is all the default policy allows. It defines no createHTML or
// createScript: any attempt to inject HTML or script text is blocked.

interface TrustedTypePolicyFactory {
  createPolicy(name: string, rules: { createScriptURL?: (url: string) => string }): unknown;
}

const factory = (globalThis as { trustedTypes?: TrustedTypePolicyFactory }).trustedTypes;

if (factory) {
  try {
    factory.createPolicy("default", {
      createScriptURL: (url) => {
        if (url.startsWith("blob:") || url === "sw.js") return url;
        throw new TypeError(`Blocked script URL: ${url.slice(0, 40)}`);
      },
    });
  } catch {
    /* already created (hot reload) */
  }
}
