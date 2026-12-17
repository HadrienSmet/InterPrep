import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { refreshAccessToken } from "@/modules/auth";

import { setAccessToken } from "./accessToken";
import { call, HTTP_METHODS } from "./call";

vi.mock("@/modules/auth", () => ({
    refreshAccessToken: vi.fn(),
}));

const API_URL = "https://api.test";

type FetchMock = Mock<(input: string, init: RequestInit) => Promise<Response>>;

const jsonResponse = (body: unknown, status = 200): Response => (
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
);
const textResponse = (body: string, status: number): Response => (new Response(body, { status }));
const getHeaders = (fetchMock: FetchMock, callIndex = 0): Record<string, string> => (
    fetchMock.mock.calls[callIndex][1].headers as Record<string, string>
);

describe("call", () => {
    let fetchMock: FetchMock;
    const refreshMock = vi.mocked(refreshAccessToken);

    beforeEach(() => {
        vi.stubEnv("VITE_API_URL", API_URL);
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        refreshMock.mockReset();
        setAccessToken(null);
    });

    describe("request building", () => {
        it("prefixes the route with VITE_API_URL and sends the in-memory access token", async () => {
            setAccessToken("access-123");
            fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

            await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe(`${API_URL}/workspaces`);
            expect(init.method).toBe("GET");
            expect(init.body).toBeUndefined();
            expect(getHeaders(fetchMock)).toEqual({
                "Content-Type": "application/json",
                "X-Requested-With": "leonor",
                Authorization: "Bearer access-123",
            });
        });

        it("includes credentials so the browser sends the httpOnly refresh token cookie to the API", async () => {
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ body: {}, method: HTTP_METHODS.POST, route: "auth/refresh", skipRefresh: true });

            expect(fetchMock.mock.calls[0][1].credentials).toBe("include");
        });

        it("sends the CSRF header expected by the server's CsrfGuard on every request", async () => {
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(getHeaders(fetchMock)["X-Requested-With"]).toBe("leonor");
        });

        it("ignores a legacy token left in localStorage", async () => {
            localStorage.setItem("authToken", "legacy-access");
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(getHeaders(fetchMock)).not.toHaveProperty("Authorization");
        });

        it("omits the Authorization header when no token is stored", async () => {
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ method: HTTP_METHODS.GET, route: "auth/verify" });

            expect(getHeaders(fetchMock)).not.toHaveProperty("Authorization");
        });

        it.each([HTTP_METHODS.POST, HTTP_METHODS.PATCH, HTTP_METHODS.PUT])("serialises the body as JSON for %s", async (method) => {
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ body: { title: "COP 31" }, method, route: "preparations" });

            expect(fetchMock.mock.calls[0][1].body).toBe("{\"title\":\"COP 31\"}");
        });

        it("lets custom headers override the defaults", async () => {
            setAccessToken("access-123");
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({
                body: {},
                headers: { Authorization: "Bearer other-789" },
                method: HTTP_METHODS.POST,
                route: "auth/unlock",
            });

            expect(getHeaders(fetchMock).Authorization).toBe("Bearer other-789");
        });
    });

    describe("response handling", () => {
        it("returns the parsed JSON body on success", async () => {
            fetchMock.mockResolvedValue(jsonResponse([{ id: "w1" }]));

            const result = await call<Array<{ id: string }>>({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(result).toEqual({ success: true, data: [{ id: "w1" }] });
        });

        it("returns the raw response text as message on HTTP errors, without throwing", async () => {
            fetchMock.mockResolvedValue(textResponse("{\"message\":\"boom\"}", 500));

            const result = await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(result).toEqual({ success: false, message: "{\"message\":\"boom\"}" });
            expect(refreshMock).not.toHaveBeenCalled();
        });

        it.each([
            ["a 204 without body", () => new Response(null, { status: 204 })],
            ["an empty 200 body", () => new Response("", { status: 200 })],
        ])("resolves data to null on %s instead of throwing", async (_label, makeResponse) => {
            fetchMock.mockResolvedValue(makeResponse());

            const result = await call({ method: HTTP_METHODS.DELETE, route: "workspaces/w1" });

            expect(result).toEqual({ success: true, data: null });
        });

        it("returns the raw text when a successful body is not JSON", async () => {
            fetchMock.mockResolvedValue(new Response("OK", { status: 200 }));

            const result = await call({ method: HTTP_METHODS.GET, route: "health" });

            expect(result).toEqual({ success: true, data: "OK" });
        });

        it("still rejects on network errors", async () => {
            fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

            await expect(call({ method: HTTP_METHODS.GET, route: "workspaces" })).rejects.toThrow("Failed to fetch");
        });
    });

    describe("token refresh", () => {
        it.each([401, 403])("refreshes the token once and retries the request after a %i", async (status) => {
            setAccessToken("expired");
            refreshMock.mockResolvedValue("fresh-token");
            fetchMock
                .mockResolvedValueOnce(textResponse("Unauthorized", status))
                .mockResolvedValueOnce(jsonResponse({ id: "w1" }));

            const result = await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(refreshMock).toHaveBeenCalledTimes(1);
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/workspaces`);
            expect(getHeaders(fetchMock, 1).Authorization).toBe("Bearer fresh-token");
            expect(fetchMock.mock.calls[1][1].credentials).toBe("include");
            expect(result).toEqual({ success: true, data: { id: "w1" } });
        });

        it("replays the same method and body on retry", async () => {
            refreshMock.mockResolvedValue("fresh-token");
            fetchMock
                .mockResolvedValueOnce(textResponse("Unauthorized", 401))
                .mockResolvedValueOnce(jsonResponse({}));

            await call({ body: { title: "t" }, method: HTTP_METHODS.PATCH, route: "preparations/p1" });

            expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PATCH", body: "{\"title\":\"t\"}" });
        });

        it("does not loop when the retried request is rejected again", async () => {
            refreshMock.mockResolvedValue("fresh-token");
            fetchMock
                .mockResolvedValueOnce(textResponse("Unauthorized", 401))
                .mockResolvedValueOnce(textResponse("Still unauthorized", 401));

            const result = await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(refreshMock).toHaveBeenCalledTimes(1);
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(result).toEqual({ success: false, message: "Still unauthorized" });
        });

        it("returns the original error without retrying when the refresh fails", async () => {
            refreshMock.mockResolvedValue(null);
            fetchMock.mockResolvedValueOnce(textResponse("Unauthorized", 401));

            const result = await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(result).toEqual({ success: false, message: "Unauthorized" });
        });

        it("never refreshes when skipRefresh is set (refresh endpoint itself)", async () => {
            fetchMock.mockResolvedValueOnce(textResponse("Unauthorized", 401));

            const result = await call({ body: {}, method: HTTP_METHODS.POST, route: "auth/refresh", skipRefresh: true });

            expect(refreshMock).not.toHaveBeenCalled();
            expect(result.success).toBe(false);
        });
    });

    describe("timeout", () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        const hangingFetch: FetchMock = vi.fn((_input: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }));

        it("aborts a pending request after 120 seconds", async () => {
            fetchMock.mockImplementation(hangingFetch);
            const pending = call({ method: HTTP_METHODS.GET, route: "workspaces" });
            const rejection = expect(pending).rejects.toThrow("Aborted");
            const signal = fetchMock.mock.calls[0][1].signal!;

            vi.advanceTimersByTime(119_999);
            expect(signal.aborted).toBe(false);

            vi.advanceTimersByTime(1);
            expect(signal.aborted).toBe(true);
            await rejection;
            expect(vi.getTimerCount()).toBe(0);
        });

        it("clears its abort timer once the response is received", async () => {
            fetchMock.mockResolvedValue(jsonResponse({}));

            await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            expect(vi.getTimerCount()).toBe(0);
            expect(fetchMock.mock.calls[0][1].signal!.aborted).toBe(false);
        });

        it("clears its abort timer when fetch rejects", async () => {
            fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

            await expect(call({ method: HTTP_METHODS.GET, route: "workspaces" })).rejects.toThrow();

            expect(vi.getTimerCount()).toBe(0);
        });

        it("uses a fresh, non-aborted signal for the retry after a refresh", async () => {
            refreshMock.mockResolvedValue("fresh-token");
            fetchMock
                .mockResolvedValueOnce(textResponse("Unauthorized", 401))
                .mockResolvedValueOnce(jsonResponse({}));

            await call({ method: HTTP_METHODS.GET, route: "workspaces" });

            const firstSignal = fetchMock.mock.calls[0][1].signal!;
            const retrySignal = fetchMock.mock.calls[1][1].signal!;
            expect(retrySignal).not.toBe(firstSignal);
            expect(retrySignal.aborted).toBe(false);
            expect(vi.getTimerCount()).toBe(0);
        });
    });
});
