package tv.marea.app;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Future;

/** Bounded native provider requests. Streaming media stays outside this bridge. */
final class HttpTransport implements AutoCloseable {
    interface Sink { void send(JSONObject event); }
    static final class Result {
        final int status;
        final String url, type;
        final byte[] body;
        Result(int status, String url, String type, byte[] body) {
            this.status = status; this.url = url; this.type = type; this.body = body;
        }
        JSONObject json(boolean binary) throws Exception {
            return new JSONObject().put("status", status).put("url", url).put("type", type)
                    .put("bytes", body.length).put("text", binary ? "" : new String(body, StandardCharsets.UTF_8));
        }
    }
    static final class SizeLimitException extends IOException {
        SizeLimitException() { super("Response exceeds the configured byte limit"); }
    }
    private volatile Set<String> allowed = java.util.Collections.emptySet();
    // Large catalog bodies are streamed to the WebView via /body instead of being embedded in a
    // JS source literal (byte[] + String + escaped JSON + source triples memory and thrashes GC
    // on low-RAM TVs). Ceiling: single-use bounded store; upgrade path is chunked transfer.
    private static final int INLINE_MAX = 1024 * 1024;
    private final Map<String, byte[]> bodies = new LinkedHashMap<>();
    private long bodyBytes;
    // Exact links learned from trusted playlists/download replies, limited to this account session.
    private final Map<String, Long> derived = new LinkedHashMap<>();
    private final ConcurrentHashMap<Integer, Job> jobs = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(4, 4, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32), Executors.defaultThreadFactory(), new ThreadPoolExecutor.AbortPolicy());
    private final Sink sink;
    private volatile boolean closed;
    private static final class Job {
        volatile boolean cancelled;
        volatile HttpURLConnection connection;
        volatile Future<?> task;
        void cancel() {
            cancelled = true;
            if (connection != null) connection.disconnect();
            if (task != null) task.cancel(true);
        }
    }

    HttpTransport(Sink sink) { this.sink = sink; }
    void configure(JSONArray roots) {
        if (roots.length() > 100) throw new IllegalArgumentException("Too many configured origins");
        Set<String> next = new HashSet<>();
        for (int i = 0; i < roots.length(); i++) next.add(PortRules.origin(roots.optString(i)));
        for (Integer id : jobs.keySet()) abort(id);
        synchronized (derived) { derived.clear(); }
        allowed = java.util.Collections.unmodifiableSet(next);
    }
    boolean permitted(String url) {
        URI u = PortRules.webUri(url);
        if (allowed.contains(PortRules.origin(url))) return true;
        if ("https".equalsIgnoreCase(u.getScheme()) && "api.opensubtitles.com".equalsIgnoreCase(u.getHost())) return true;
        synchronized (derived) {
            Long expiry = derived.get(url);
            if (expiry == null) return false;
            if (expiry < System.currentTimeMillis()) { derived.remove(url); return false; }
            return true;
        }
    }
    void require(String url) {
        if (!permitted(url)) throw new IllegalArgumentException("Address is not a configured provider or a trusted download");
    }
    private void requireRequest(String url) throws IOException {
        require(url);
        if (!allowed.contains(PortRules.origin(url))) publicAddress(url);
    }
    private void publicAddress(String url) throws IOException {
        if (!PortRules.publicRedirect(url)) throw new IOException("Private destination refused");
        for (InetAddress a : InetAddress.getAllByName(PortRules.webUri(url).getHost())) {
            if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress()
                    || a.isSiteLocalAddress() || a.isMulticastAddress()) throw new IOException("Private destination refused");
        }
    }
    void redirectAllowed(String from, String to) throws IOException {
        URI origin = PortRules.webUri(from), destination = PortRules.webUri(to);
        if ("https".equalsIgnoreCase(origin.getScheme()) && "http".equalsIgnoreCase(destination.getScheme()))
            throw new IOException("Insecure redirect refused");
        if (allowed.contains(PortRules.origin(to)) || PortRules.origin(from).equals(PortRules.origin(to))) return;
        publicAddress(to);
    }
    // Each Media3 manifest/segment request is checked independently, including redirects.
    void mediaAddress(String initial, String url) throws IOException {
        require(initial);
        if (initial.equals(url)) { requireRequest(url); return; }
        redirectAllowed(initial, url);
    }
    private void remember(String source, String url) throws IOException {
        redirectAllowed(source, url);
        synchronized (derived) {
            while (derived.size() >= 256) derived.remove(derived.keySet().iterator().next());
            derived.put(url, System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(10));
        }
    }
    private void learnLinks(Result r) throws Exception {
        if (r.status < 200 || r.status >= 300) return;
        // Only playlists need link learning; probe a prefix before decoding huge JSON catalogs.
        String head = new String(r.body, 0, Math.min(r.body.length, 64), StandardCharsets.UTF_8).trim();
        if (!head.startsWith("#EXTM3U")) return;
        String text = new String(r.body, StandardCharsets.UTF_8).trim();
        int count = 0;
        for (String line : text.split("\\r?\\n")) {
            String link = line.trim();
            if (link.isEmpty() || link.startsWith("#")) continue;
            if (++count > 32) break;
            try { remember(r.url, URI.create(r.url).resolve(link).toString()); }
            catch (IllegalArgumentException | IOException ignored) { /* Unsafe entries stay untrusted. */ }
        }
    }
    void request(int id, JSONObject opts) {
        if (id <= 0 || closed) return;
        Job job = new Job();
        if (jobs.putIfAbsent(id, job) != null) { error(id, "NETWORK", "Duplicate request"); return; }
        try {
            job.task = workers.submit(() -> {
                try {
                    if (job.cancelled) return;
                    String url = opts.getString("url"); requireRequest(url);
                    boolean binary = opts.optBoolean("binary");
                    Result r = fetch(url, opts, job, binary ? 4096 : PortRules.RESPONSE_LIMIT, id);
                    if (!binary && !job.cancelled) {
                        learnLinks(r);
                        if ("api.opensubtitles.com".equalsIgnoreCase(URI.create(url).getHost())
                                && URI.create(url).getPath().endsWith("/download") && r.status == 200) {
                            String link = new JSONObject(new String(r.body, StandardCharsets.UTF_8)).optString("link");
                            if (!link.isEmpty()) remember(url, link);
                        }
                    }
                    if (!job.cancelled && !closed) sink.send(new JSONObject().put("id", id).put("result", resultJson(r, binary)));
                } catch (SocketTimeoutException e) { if (!job.cancelled) error(id, "TIMEOUT", "Request timed out"); }
                catch (SizeLimitException e) { if (!job.cancelled) error(id, "SIZE_LIMIT", "Response exceeds the " + (PortRules.RESPONSE_LIMIT / (1024 * 1024)) + " MiB limit"); }
                catch (Exception e) { if (!job.cancelled) error(id, "NETWORK", "Request failed"); }
                finally { jobs.remove(id, job); if (job.connection != null) job.connection.disconnect(); }
            });
            if (job.cancelled) job.cancel();
        } catch (java.util.concurrent.RejectedExecutionException e) {
            jobs.remove(id); error(id, "NETWORK", "Request queue is full");
        }
    }
    private void error(int id, String code, String detail) {
        if (closed) return;
        try { sink.send(new JSONObject().put("id", id).put("error", new JSONObject().put("code", code).put("detail", detail))); }
        catch (Exception ignored) { /* Bounded primitive JSON values. */ }
    }
    private JSONObject resultJson(Result r, boolean binary) throws Exception {
        if (!binary && r.body.length > INLINE_MAX) {
            String token = java.util.UUID.randomUUID().toString();
            synchronized (bodies) {
                bodies.put(token, r.body); bodyBytes += r.body.length;
                while (!bodies.isEmpty() && (bodies.size() > 4 || bodyBytes > 96L * 1024 * 1024)) {
                    String old = bodies.keySet().iterator().next(); bodyBytes -= bodies.remove(old).length;
                }
            }
            return new JSONObject().put("status", r.status).put("url", r.url).put("type", r.type)
                    .put("bytes", r.body.length).put("text", "").put("textRef", PortRules.ORIGIN + "/body?t=" + token);
        }
        return r.json(binary);
    }
    byte[] takeBody(String token) {
        synchronized (bodies) {
            byte[] body = bodies.remove(token);
            if (body != null) bodyBytes -= body.length;
            return body;
        }
    }
    void abort(int id) {
        Job job = jobs.remove(id);
        if (job != null) { job.cancel(); error(id, "ABORTED", "Request cancelled"); }
    }
    private Result fetch(String initial, JSONObject opts, Job job, int limit, int id) throws Exception {
        String url = initial, method = opts.optString("method", "GET").toUpperCase(Locale.ROOT);
        if (!java.util.Arrays.asList("GET", "POST", "HEAD", "PUT", "DELETE", "OPTIONS").contains(method))
            throw new IllegalArgumentException("Unsupported HTTP method");
        byte[] body = opts.optString("body", "").getBytes(StandardCharsets.UTF_8);
        if (body.length > PortRules.TEXT_LIMIT) throw new SizeLimitException();
        JSONObject headers = opts.optJSONObject("headers");
        int timeout = Math.max(1000, Math.min(60000, opts.optInt("timeout", 20000)));
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeout);
        for (int redirects = 0; redirects <= 8; redirects++) {
            if (job.cancelled || closed) throw new IOException("Cancelled");
            int remaining = remaining(deadline);
            HttpURLConnection c = (HttpURLConnection) URI.create(url).toURL().openConnection();
            job.connection = c;
            try {
                c.setInstanceFollowRedirects(false); c.setConnectTimeout(remaining); c.setReadTimeout(remaining); c.setRequestMethod(method);
                c.setRequestProperty("User-Agent", "MareaTV/1.0 AndroidTV");
                c.setRequestProperty("Accept-Encoding", "identity");
                if (headers != null) for (Iterator<String> it = headers.keys(); it.hasNext();) {
                    String h = it.next(), v = headers.getString(h); PortRules.header(h, v);
                    if (h.equalsIgnoreCase("Host") || h.equalsIgnoreCase("Connection") || h.equalsIgnoreCase("Content-Length")) continue;
                    if (PortRules.sensitiveHeader(h) && !PortRules.origin(initial).equals(PortRules.origin(url))) continue;
                    c.setRequestProperty(h, v);
                }
                if (method.equals("POST") || method.equals("PUT")) {
                    c.setDoOutput(true); c.setFixedLengthStreamingMode(body.length);
                    try (java.io.OutputStream out = c.getOutputStream()) { out.write(body); }
                }
                int status = c.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = c.getHeaderField("Location"); if (location == null) throw new IOException("Missing redirect address");
                    String next = URI.create(url).resolve(location).toString(); redirectAllowed(url, next); url = next;
                    if (status == 303 || ((status == 301 || status == 302) && method.equals("POST"))) { method = "GET"; body = new byte[0]; }
                    continue;
                }
                String type = c.getContentType(); if (type == null) type = "application/octet-stream";
                long total = c.getContentLengthLong();
                // Keep definitive HTTP errors even if an error page is huge.
                int responseLimit = status >= 400 ? Math.min(4096, limit) : limit;
                boolean prefixOnly = responseLimit == 4096;
                if (!prefixOnly && total > responseLimit) throw new SizeLimitException();
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                InputStream stream = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (stream != null) try (InputStream in = stream) {
                    byte[] buf = new byte[8192]; long last = 0;
                    while (true) {
                        if (job.cancelled || closed) throw new IOException("Cancelled");
                        c.setReadTimeout(remaining(deadline));
                        int n = in.read(buf, 0, prefixOnly ? Math.min(buf.length, responseLimit - out.size()) : buf.length);
                        if (n < 0) break;
                        if (out.size() + n > responseLimit) throw new SizeLimitException();
                        out.write(buf, 0, n);
                        long now = System.nanoTime();
                        if (id > 0 && !job.cancelled && now - last > TimeUnit.MILLISECONDS.toNanos(100)) {
                            last = now; sink.send(new JSONObject().put("id", id).put("progress", true).put("loaded", out.size()).put("total", Math.max(0, total)));
                        }
                        if (prefixOnly && out.size() > 0) break;
                    }
                }
                return new Result(status, url, type, out.toByteArray());
            } finally { c.disconnect(); }
        }
        throw new IOException("Too many redirects");
    }
    private static int remaining(long deadline) throws SocketTimeoutException {
        long ms = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
        if (ms <= 0) throw new SocketTimeoutException();
        return (int) Math.min(Integer.MAX_VALUE, ms);
    }
    Result artwork(String url) throws Exception {
        Job job = new Job();
        // Use the same four workers as provider requests, even on WebView interception threads.
        Future<Result> task = workers.submit(() -> {
            if (permitted(url)) requireRequest(url); else publicAddress(url);
            return fetch(url, new JSONObject().put("timeout", 12000), job, 2 * 1024 * 1024, 0);
        });
        job.task = task;
        try { return task.get(15, TimeUnit.SECONDS); }
        finally { job.cancel(); }
    }
    @Override public void close() {
        closed = true;
        for (Integer id : jobs.keySet()) abort(id);
        workers.shutdownNow();
        synchronized (derived) { derived.clear(); }
        synchronized (bodies) { bodies.clear(); bodyBytes = 0; }
    }
}
