// The Worker Images binding is request-scoped. Keep one instance of each
// binding in its own async context, never in global mutable request state.
import { AsyncLocalStorage } from "node:async_hooks";
export const assets = new AsyncLocalStorage<{fetch(request:Request):Promise<Response>}>();
