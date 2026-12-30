/** Test helpers: a scripted fetch that records every call. No network is used. */

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

type Responder = Response | Error | ((call: RecordedCall) => Response | Promise<Response>);

export function mockFetch(...responders: Responder[]): typeof fetch & { calls: RecordedCall[] } {
  const queue = [...responders];
  const calls: RecordedCall[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : undefined,
    };
    calls.push(call);
    const next = queue.shift();
    if (next === undefined) throw new Error(`Unexpected request: ${call.method} ${call.url}`);
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(call) : next;
  }) as typeof fetch & { calls: RecordedCall[] };
  fn.calls = calls;
  return fn;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; odata.metadata=minimal", ...headers },
  });
}

export function bcError(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return json({ error: { code, message } }, status, headers);
}

export const TENANT = "00000000-0000-0000-0000-000000000001";
export const COMPANY = "11111111-2222-3333-4444-555555555555";
export const RECORD_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
