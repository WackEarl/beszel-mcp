export class PocketBaseClient {
    baseUrl;
    email;
    password;
    token = null;
    constructor(baseUrl, email, password) {
        this.baseUrl = baseUrl;
        this.email = email;
        this.password = password;
    }
    async authenticate() {
        if (!this.email || !this.password) {
            return;
        }
        const response = await fetch(`${this.baseUrl}/api/collections/users/auth-with-password`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                identity: this.email,
                password: this.password,
            }),
        });
        if (!response.ok) {
            const text = await response.text();
            throw new Error(`Failed to authenticate with PocketBase: ${text}`);
        }
        const data = (await response.json());
        this.token = data.token ?? null;
    }
    getHeaders() {
        const headers = {
            "Content-Type": "application/json",
        };
        if (this.token) {
            headers.Authorization = `Bearer ${this.token}`;
        }
        return headers;
    }
    async getList(collection, params = {}) {
        const searchParams = new URLSearchParams();
        searchParams.set("page", String(params.page ?? 1));
        searchParams.set("perPage", String(params.perPage ?? 50));
        if (params.filter) {
            searchParams.set("filter", params.filter);
        }
        if (params.sort) {
            searchParams.set("sort", params.sort);
        }
        if (params.expand) {
            searchParams.set("expand", params.expand);
        }
        const url = `${this.baseUrl}/api/collections/${collection}/records?${searchParams}`;
        const response = await fetch(url, {
            headers: this.getHeaders(),
        });
        if (!response.ok) {
            const text = await response.text();
            throw new Error(`Failed to get records from ${collection}: ${text}`);
        }
        return (await response.json());
    }
    buildTimeFilter(field, startTime, endTime) {
        const filters = [];
        if (startTime) {
            filters.push(`${field} >= '${startTime}'`);
        }
        if (endTime) {
            filters.push(`${field} <= '${endTime}'`);
        }
        return filters.join(" && ");
    }
}
let client = null;
export function getClient() {
    if (client) {
        return client;
    }
    const baseUrl = process.env.BESZEL_URL;
    if (!baseUrl) {
        throw new Error("BESZEL_URL environment variable is required (e.g. http://localhost:8090)");
    }
    client = new PocketBaseClient(baseUrl.replace(/\/$/, ""), process.env.BESZEL_EMAIL, process.env.BESZEL_PASSWORD);
    return client;
}
export async function ensureAuthenticated(pbClient) {
    if (process.env.BESZEL_EMAIL && process.env.BESZEL_PASSWORD) {
        await pbClient.authenticate();
    }
}
