declare namespace Cloudflare {
  interface Env {
    BUCKET: R2Bucket;
    DB: D1Database;
    PORTAL_ADMIN_BOOTSTRAP?: string;
  }
}
