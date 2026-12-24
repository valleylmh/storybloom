// Expose the web request and cookie primitives used by our API route handlers.
import { RequestCookies, ResponseCookies } from "next/dist/compiled/@edge-runtime/cookies";
export class NextRequest extends Request {
  get nextUrl() { return new URL(this.url); }
  get cookies() { return new RequestCookies(this.headers); }
}
export class NextResponse extends Response {
  get cookies() { return new ResponseCookies(this.headers); }
  static json(value: unknown, init?: ResponseInit) {
    const headers = new Headers(init?.headers);
    headers.set("Content-Type","application/json; charset=utf-8");
    return new NextResponse(JSON.stringify(value), { ...init, headers });
  }
}
export function after(): never {
  throw new Error("This deployment requires durable generation jobs");
}
