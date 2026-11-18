package tv.marea.app;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.HttpDataSource;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Media3 streaming transport: ranges stay native and every destination is validated. */
@UnstableApi
final class PolicyDataSource extends BaseDataSource implements HttpDataSource {
    static DataSource.Factory factory(HttpTransport policy, String initial, String userAgent) {
        return () -> new PolicyDataSource(policy, initial, userAgent);
    }
    private final HttpTransport policy;
    private final String initial, userAgent;
    private final Map<String, String> properties = new HashMap<>();
    private volatile HttpURLConnection connection;
    private InputStream input;
    private DataSpec spec;
    private Uri finalUri;
    private boolean opened;
    private long remaining;
    private int responseCode = -1;
    PolicyDataSource(HttpTransport policy, String initial, String userAgent) {
        super(true); this.policy = policy; this.initial = initial;
        this.userAgent = userAgent.isEmpty() ? "MareaTV/1.0 AndroidTV" : userAgent;
    }
    @Override public void setRequestProperty(String name, String value) { PortRules.header(name, value); properties.put(name, value); }
    @Override public void clearRequestProperty(String name) { properties.remove(name); }
    @Override public void clearAllRequestProperties() { properties.clear(); }
    @Override public long open(DataSpec dataSpec) throws HttpDataSourceException {
        spec = dataSpec; transferInitializing(spec);
        String url = spec.uri.toString();
        try {
            Map<String, String> headers = new HashMap<>(properties); headers.putAll(spec.httpRequestHeaders);
            for (int redirects = 0; redirects <= 8; redirects++) {
                policy.mediaAddress(initial, url);
                HttpURLConnection c = (HttpURLConnection) URI.create(url).toURL().openConnection(); connection = c;
                c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(15000);
                c.setRequestProperty("User-Agent", userAgent); c.setRequestProperty("Accept-Encoding", "identity");
                for (Map.Entry<String, String> h : headers.entrySet()) {
                    PortRules.header(h.getKey(), h.getValue());
                    if (PortRules.sensitiveHeader(h.getKey()) && !PortRules.origin(initial).equals(PortRules.origin(url))) continue;
                    if (h.getKey().equalsIgnoreCase("Host") || h.getKey().equalsIgnoreCase("Connection") || h.getKey().equalsIgnoreCase("Content-Length")) continue;
                    c.setRequestProperty(h.getKey(), h.getValue());
                }
                if (spec.position > 0 || spec.length != C.LENGTH_UNSET) {
                    String range = "bytes=" + spec.position + "-";
                    if (spec.length != C.LENGTH_UNSET) range += spec.position + spec.length - 1;
                    c.setRequestProperty("Range", range);
                }
                // ExoPlayer manifests and media fragments use GET/HEAD, with no bridge buffering.
                c.setRequestMethod(spec.getHttpMethodString());
                if (spec.httpBody != null) {
                    if (spec.httpBody.length > PortRules.TEXT_LIMIT) throw new IOException("Request exceeds byte limit");
                    c.setDoOutput(true); c.setFixedLengthStreamingMode(spec.httpBody.length);
                    try (java.io.OutputStream out = c.getOutputStream()) { out.write(spec.httpBody); }
                }
                responseCode = c.getResponseCode();
                if (responseCode == 301 || responseCode == 302 || responseCode == 303 || responseCode == 307 || responseCode == 308) {
                    String location = c.getHeaderField("Location"); if (location == null) throw new IOException("Missing redirect");
                    String next = URI.create(url).resolve(location).toString(); policy.redirectAllowed(url, next);
                    c.disconnect(); connection = null; url = next; continue;
                }
                if (responseCode < 200 || responseCode > 299) {
                    throw new InvalidResponseCodeException(responseCode, c.getResponseMessage(), null,
                            c.getHeaderFields(), spec, new byte[0]);
                }
                finalUri = Uri.parse(url); input = c.getInputStream();
                long skip = responseCode == 200 ? spec.position : 0;
                long length = c.getContentLengthLong();
                remaining = spec.length != C.LENGTH_UNSET ? spec.length : length < 0 ? C.LENGTH_UNSET : Math.max(0, length - skip);
                opened = true; transferStarted(spec);
                byte[] scratch = new byte[8192];
                while (skip > 0) {
                    if (Thread.currentThread().isInterrupted()) throw new java.io.InterruptedIOException();
                    int n = input.read(scratch, 0, (int) Math.min(skip, scratch.length));
                    if (n < 0) throw new java.io.EOFException();
                    skip -= n; bytesTransferred(n);
                }
                return remaining;
            }
            throw new IOException("Too many redirects");
        } catch (HttpDataSourceException e) { cleanup(); throw e; }
        catch (Exception e) {
            cleanup(); throw new HttpDataSourceException(new IOException("Media connection failed", e), spec,
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSourceException.TYPE_OPEN);
        }
    }
    @Override public int read(byte[] buffer, int offset, int length) throws HttpDataSourceException {
        if (length == 0) return 0;
        if (remaining == 0) return C.RESULT_END_OF_INPUT;
        try {
            int n = input.read(buffer, offset, remaining == C.LENGTH_UNSET ? length : (int) Math.min(length, remaining));
            if (n < 0) return C.RESULT_END_OF_INPUT;
            if (remaining != C.LENGTH_UNSET) remaining -= n;
            bytesTransferred(n); return n;
        } catch (IOException e) { throw new HttpDataSourceException(e, spec, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSourceException.TYPE_READ); }
    }
    @Override public Uri getUri() { return finalUri; }
    @Override public int getResponseCode() { return responseCode; }
    @Override public Map<String, List<String>> getResponseHeaders() {
        return connection == null ? Collections.emptyMap() : connection.getHeaderFields();
    }
    private void cleanup() {
        try { if (input != null) input.close(); } catch (IOException ignored) { }
        input = null;
        if (connection != null) { connection.disconnect(); connection = null; }
        if (opened) { opened = false; transferEnded(); }
        finalUri = null;
    }
    @Override public void close() { cleanup(); }
}
