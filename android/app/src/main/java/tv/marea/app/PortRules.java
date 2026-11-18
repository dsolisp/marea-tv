package tv.marea.app;

import java.net.URI;
import java.util.Locale;
import org.json.JSONObject;

/** Pure boundary rules shared by the shell, transport, and JVM tests. */
final class PortRules {
    static final int TEXT_LIMIT = 16 * 1024 * 1024;
    // Ceiling for provider text responses (live/VOD/series catalogs). Tizen's XHR has no
    // cap and real VOD lists exceed TEXT_LIMIT, so responses get a larger bounded ceiling.
    // Upgrade path: stream/chunk catalogs beyond this instead of raising it further.
    static final int RESPONSE_LIMIT = 64 * 1024 * 1024;
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private PortRules() {}

    static URI webUri(String value) {
        if (value == null || value.length() > 8192) throw new IllegalArgumentException("Invalid address");
        URI uri = URI.create(value);
        String scheme = uri.getScheme();
        if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) || uri.getHost() == null
                || uri.getRawUserInfo() != null || uri.getPort() > 65535) {
            throw new IllegalArgumentException("Only HTTP(S) addresses without user-info are supported");
        }
        return uri;
    }

    static String origin(String value) {
        URI u = webUri(value);
        int port = u.getPort();
        String scheme = u.getScheme().toLowerCase(Locale.ROOT);
        if (port < 0) port = "https".equals(scheme) ? 443 : 80;
        return scheme + "://" + u.getHost().toLowerCase(Locale.ROOT) + ":" + port;
    }

    static void header(String name, String value) {
        if (name == null || value == null || !name.matches("[A-Za-z0-9-]{1,80}")
                || value.length() > 8192 || value.contains("\r") || value.contains("\n"))
            throw new IllegalArgumentException("Invalid HTTP header");
    }

    static void validate(String op, JSONObject args, int id) throws Exception {
        if (id < 0 || args.length() > 32) throw new IllegalArgumentException("Invalid command envelope");
        switch (op) {
            case "hello": case "exit": case "backup.open": break;
            case "session.reply":
                if (args.getInt("request") <= 0 || args.getInt("generation") <= 0) throw new IllegalArgumentException("Invalid session reply");
                args.getBoolean("ok"); break;
            case "editing": args.getBoolean("editing"); break;
            case "network.configure":
                if (args.getJSONArray("roots").length() > 100) throw new IllegalArgumentException("Too many roots");
                for (int i = 0; i < args.getJSONArray("roots").length(); i++) webUri(args.getJSONArray("roots").getString(i));
                break;
            case "http":
                webUri(args.getString("url"));
                if (args.optString("body").getBytes(java.nio.charset.StandardCharsets.UTF_8).length > TEXT_LIMIT)
                    throw new IllegalArgumentException("Body exceeds byte limit");
                break;
            case "http.abort": if (args.getInt("id") <= 0) throw new IllegalArgumentException("Invalid request ID"); break;
            case "rectangle": rect(args.getDouble("x"), args.getDouble("y"), args.getDouble("w"), args.getDouble("h"),
                    args.getDouble("vw"), args.getDouble("vh"), 1920, 1080); break;
            case "backup.copy": case "backup.save":
                if (args.getString("text").getBytes(java.nio.charset.StandardCharsets.UTF_8).length > TEXT_LIMIT)
                    throw new IllegalArgumentException("Backup exceeds byte limit");
                break;
            case "player.prepare":
                webUri(args.getString("url"));
                JSONObject opts = args.optJSONObject("opts");
                if (opts != null) {
                    header("User-Agent", opts.optString("userAgent"));
                    double start = opts.optDouble("startMs", 0);
                    if (!Double.isFinite(start) || start < 0 || start > 31536000000L) throw new IllegalArgumentException("Invalid start position");
                }
                break;
            case "player.play": case "player.pause": case "player.stop": break;
            case "player.seek":
                double ms = args.getDouble("ms");
                if (!Double.isFinite(ms) || ms < 0 || ms > 31536000000L) throw new IllegalArgumentException("Invalid seek");
                break;
            case "player.track":
                if (args.getInt("index") < 0 || !java.util.Arrays.asList("AUDIO", "TEXT").contains(args.getString("type")))
                    throw new IllegalArgumentException("Invalid track");
                break;
            case "player.subtitle": args.getBoolean("hidden"); break;
            case "player.mode":
                if (!java.util.Arrays.asList("PLAYER_DISPLAY_MODE_FULL_SCREEN", "PLAYER_DISPLAY_MODE_LETTER_BOX", "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO")
                        .contains(args.getString("mode"))) throw new IllegalArgumentException("Invalid display mode");
                break;
            default: throw new IllegalArgumentException("Unknown command");
        }
        if (op.startsWith("player.") && args.getInt("generation") <= 0) throw new IllegalArgumentException("Invalid generation");
        if ((op.equals("http") || op.startsWith("backup.") || op.equals("player.prepare") || op.equals("player.seek")) && id <= 0)
            throw new IllegalArgumentException("Acknowledgment ID required");
    }

    static boolean sensitiveHeader(String name) {
        return name.equalsIgnoreCase("authorization") || name.equalsIgnoreCase("api-key")
                || name.equalsIgnoreCase("cookie") || name.equalsIgnoreCase("proxy-authorization");
    }

    static boolean publicRedirect(String value) {
        String host = webUri(value).getHost().toLowerCase(Locale.ROOT).replace("[", "").replace("]", "");
        // Providers may redirect to a CDN; never allow that to pivot into LAN/system endpoints.
        if (host.equals("localhost") || host.endsWith(".local") || host.equals("::1")
                || host.startsWith("127.") || host.startsWith("169.254.") || host.startsWith("10.")
                || host.startsWith("192.168.") || host.startsWith("0.") || host.startsWith("fc") && host.contains(":")
                || host.startsWith("fd") && host.contains(":")) return false;
        if (host.startsWith("172.")) {
            String[] parts = host.split("\\.");
            if (parts.length > 1 && parts[1].matches("[0-9]+")) { int n = Integer.parseInt(parts[1]); if (n >= 16 && n <= 31) return false; }
        }
        return true;
    }

    static int key(int androidCode) {
        if (androidCode >= 7 && androidCode <= 16) return 48 + androidCode - 7;
        switch (androidCode) {
            case 19: return 38; case 20: return 40; case 21: return 37; case 22: return 39;
            case 23: case 66: case 160: return 13;
            case 4: case 111: return 10009;
            case 85: return 10252; case 126: return 415; case 127: return 19;
            case 86: return 413; case 89: return 412; case 90: return 417;
            case 166: return 427; case 167: return 428;
            case 183: return 403; case 184: return 404; case 185: return 405; case 186: return 406;
            case 165: return 457;
            // KEYCODE_SEARCH (84) abre el catalogo explorable; 10225 es el codigo que la UI ya usa.
            case 84: return 10225;
            default: return 0;
        }
    }

    static int[] rect(double x, double y, double w, double h, double vw, double vh, int width, int height) {
        if (!Double.isFinite(x + y + w + h + vw + vh) || vw <= 0 || vh <= 0 || w <= 0 || h <= 0)
            throw new IllegalArgumentException("Invalid video rectangle");
        int left = Math.max(0, Math.min(width, (int) Math.round(x * width / vw)));
        int top = Math.max(0, Math.min(height, (int) Math.round(y * height / vh)));
        int right = Math.max(left, Math.min(width, (int) Math.round((x + w) * width / vw)));
        int bottom = Math.max(top, Math.min(height, (int) Math.round((y + h) * height / vh)));
        return new int[]{left, top, right - left, bottom - top};
    }
}
