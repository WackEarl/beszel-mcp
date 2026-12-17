import {
  ToolError,
  describePocketBaseFailure,
} from "./errors.js";

/**
 * Small PocketBase client for the write tools.
 *
 * It is separate from the read client on purpose: it authenticates strictly
 * (no anonymous fallback), remembers the logged-in user's id, and turns every
 * failure into a ToolError without raw response bodies.
 */

export type RecordData = Record<string, unknown>;

export interface ListResult {
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  items: RecordData[];
}

export interface ListOptions {
  filter?: string;
  fields?: string;
  page?: number;
  perPage?: number;
}

const REQUEST_TIMEOUT_MS = 15_000;

/** PocketBase record ids are 15 characters of [a-z0-9]. */
export const RECORD_ID = /^[a-z0-9]{15}$/;

export class BeszelWriteClient {
  private token: string | null = null;
  private userId: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly email: string | undefined,
    private readonly password: string | undefined,
  ) {}

  /** Values that must never appear in tool output or error messages. */
  secrets(): string[] {
    return [this.password, this.token].filter(
      (v): v is string => typeof v === "string" && v.length > 0,
    );
  }

  /**
   * Log in and return the id of the logged-in user. Write tools always act on
   * behalf of this user; the id is never taken from tool arguments.
   */
  async authenticate(): Promise<string> {
    if (!this.email || !this.password) {
      throw new ToolError(
        "Write tools need a Beszel login: set BESZEL_EMAIL and BESZEL_PASSWORD.",
      );
    }

    const response = await this.fetchSafe(
      `${this.baseUrl}/api/collections/users/auth-with-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identity: this.email, password: this.password }),
      },
      "log in",
    );

    if (!response.ok) {
      throw new ToolError(
        `Beszel login failed (HTTP ${response.status}). Check BESZEL_EMAIL and BESZEL_PASSWORD.`,
      );
    }

    let data: { token?: unknown; record?: { id?: unknown } };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      throw new ToolError("Beszel login returned an unreadable answer.");
    }
    const id = data.record?.id;
    if (
      typeof data.token !== "string" ||
      typeof id !== "string" ||
      !RECORD_ID.test(id)
    ) {
      throw new ToolError("Beszel login returned an unexpected answer.");
    }

    this.token = data.token;
    this.userId = id;
    return id;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  private async fetchSafe(
    url: string,
    init: RequestInit,
    action: string,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // Network error messages can contain the URL; keep them out.
      throw new ToolError(
        `Could not reach Beszel to ${action}. Check BESZEL_URL and that the server is running.`,
      );
    }
  }

  private async send(
    method: string,
    path: string,
    body: RecordData | undefined,
    action: string,
  ): Promise<RecordData> {
    if (!this.token) {
      throw new ToolError("Internal error: not authenticated.");
    }
    const response = await this.fetchSafe(
      `${this.baseUrl}${path}`,
      {
        method,
        headers: this.headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      action,
    );

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw describePocketBaseFailure(action, response.status, text);
    }
    if (response.status === 204) {
      return {};
    }
    try {
      return (await response.json()) as RecordData;
    } catch {
      throw new ToolError(`Beszel returned an unreadable answer to ${action}.`);
    }
  }

  async list(
    collection: string,
    options: ListOptions,
    action: string,
  ): Promise<ListResult> {
    const params = new URLSearchParams();
    params.set("page", String(options.page ?? 1));
    params.set("perPage", String(options.perPage ?? 100));
    if (options.filter) {
      params.set("filter", options.filter);
    }
    if (options.fields) {
      params.set("fields", options.fields);
    }
    const result = await this.send(
      "GET",
      `/api/collections/${collection}/records?${params}`,
      undefined,
      action,
    );
    if (!Array.isArray(result.items)) {
      throw new ToolError(`Beszel returned an unexpected list for ${action}.`);
    }
    return result as unknown as ListResult;
  }

  create(
    collection: string,
    body: RecordData,
    action: string,
  ): Promise<RecordData> {
    return this.send(
      "POST",
      `/api/collections/${collection}/records`,
      body,
      action,
    );
  }

  update(
    collection: string,
    id: string,
    body: RecordData,
    action: string,
  ): Promise<RecordData> {
    this.assertId(id);
    return this.send(
      "PATCH",
      `/api/collections/${collection}/records/${id}`,
      body,
      action,
    );
  }

  async remove(collection: string, id: string, action: string): Promise<void> {
    this.assertId(id);
    await this.send(
      "DELETE",
      `/api/collections/${collection}/records/${id}`,
      undefined,
      action,
    );
  }

  private assertId(id: string): void {
    if (!RECORD_ID.test(id)) {
      throw new ToolError("Invalid record id.");
    }
  }
}

let writeClient: BeszelWriteClient | null = null;

export function getWriteClient(): BeszelWriteClient {
  if (writeClient) {
    return writeClient;
  }
  const baseUrl = process.env.BESZEL_URL;
  if (!baseUrl) {
    throw new ToolError(
      "BESZEL_URL environment variable is required (e.g. http://localhost:8090)",
    );
  }
  writeClient = new BeszelWriteClient(
    baseUrl.replace(/\/$/, ""),
    process.env.BESZEL_EMAIL,
    process.env.BESZEL_PASSWORD,
  );
  return writeClient;
}

/** Forget the cached client (used by tests after changing the environment). */
export function resetWriteClient(): void {
  writeClient = null;
}
