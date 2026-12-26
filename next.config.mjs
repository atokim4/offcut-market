const csp = ["default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", `img-src 'self' https://*.supabase.co ${process.env.PHOTO_ORIGIN ?? ""}`.trim(), "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join("; ");
export default {
  poweredByHeader: false,
  images: { unoptimized: true },
  experimental: { serverActions: { bodySizeLimit: "2mb" } }, // a picture may have 1 MB
  headers: async () => [{ source: "/:path*", headers: [
    { key: "content-security-policy", value: csp }, { key: "x-content-type-options", value: "nosniff" }, { key: "referrer-policy", value: "same-origin" },
  ] }],
};
