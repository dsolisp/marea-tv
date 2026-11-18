package tv.marea.app;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public final class PortRulesTest {
    @Test public void remoteKeysMapAndSystemKeysRemainOwnedByAndroid() {
        int[][] pairs = {{19,38},{20,40},{21,37},{22,39},{23,13},{66,13},{160,13},
                {4,10009},{111,10009},{85,10252},{126,415},{127,19},{86,413},{89,412},{90,417},
                {166,427},{167,428},{183,403},{184,404},{185,405},{186,406},{165,457},{84,10225}};
        for (int[] p : pairs) assertEquals(p[1], PortRules.key(p[0]));
        for (int digit = 0; digit < 10; digit++) assertEquals(48 + digit, PortRules.key(7 + digit));
        for (int system : new int[]{3,24,25,26,164,999}) assertEquals(0, PortRules.key(system));
    }
    @Test public void rectanglesScaleAt720p1080pAnd4k() {
        assertArrayEquals(new int[]{640,360,640,360}, PortRules.rect(960,540,960,540,1920,1080,1280,720));
        assertArrayEquals(new int[]{960,540,960,540}, PortRules.rect(960,540,960,540,1920,1080,1920,1080));
        assertArrayEquals(new int[]{1920,1080,1920,1080}, PortRules.rect(960,540,960,540,1920,1080,3840,2160));
        assertArrayEquals(new int[]{0,0,100,80}, PortRules.rect(-20,-20,120,100,1920,1080,1920,1080));
    }
    @Test public void invalidRectanglesAndUrisAreRejected() {
        assertThrows(IllegalArgumentException.class, () -> PortRules.rect(0,0,0,1,1920,1080,1920,1080));
        assertThrows(IllegalArgumentException.class, () -> PortRules.rect(0,0,1,1,0,1080,1920,1080));
        assertThrows(IllegalArgumentException.class, () -> PortRules.rect(Double.NaN,0,1,1,1,1,1,1));
        for (String url : new String[]{"file:///etc/passwd", "javascript:alert(1)", "https://u:p@host/a", "http://host:99999", "https:///nohost"})
            assertThrows(IllegalArgumentException.class, () -> PortRules.webUri(url));
        assertEquals("https://example.com:443", PortRules.origin("HTTPS://EXAMPLE.COM/path?q=1"));
        assertEquals("http://example.com:8080", PortRules.origin("http://example.com:8080/path"));
    }
    @Test public void publicRedirectsRejectLanAndLoopback() {
        for (String host : new String[]{"localhost", "device.local", "127.0.0.1", "169.254.2.3", "10.1.2.3", "192.168.0.2", "172.16.2.3", "172.31.1.1", "[::1]", "[fd00::1]"})
            assertFalse(host, PortRules.publicRedirect("http://" + host + "/a"));
        assertTrue(PortRules.publicRedirect("https://cdn.example.com/a"));
        assertTrue(PortRules.publicRedirect("http://172.32.1.1/a"));
        assertTrue(PortRules.publicRedirect("https://172.example.com/a"));
    }
    @Test public void sensitiveAndInjectedHeadersAreDetected() {
        for (String h : new String[]{"Authorization", "API-Key", "Cookie", "Proxy-Authorization"}) assertTrue(PortRules.sensitiveHeader(h));
        assertFalse(PortRules.sensitiveHeader("User-Agent"));
        PortRules.header("User-Agent", "MareaTV/1.0");
        assertThrows(IllegalArgumentException.class, () -> PortRules.header("Host\n", "x"));
        assertThrows(IllegalArgumentException.class, () -> PortRules.header("Referer", "https://host/\r\nCookie: x"));
    }
    @Test public void sessionRepliesAndResumeOptionsAreBounded() throws Exception {
        PortRules.validate("session.reply", new JSONObject().put("request",1).put("generation",2).put("ok",true), 1);
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("session.reply", new JSONObject().put("request",0).put("generation",2).put("ok",true), 1));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("session.reply", new JSONObject().put("request",1).put("generation",0).put("ok",false), 1));
        JSONObject a = new JSONObject().put("generation",1).put("url","https://provider.example/fixture.mkv");
        PortRules.validate("player.prepare", a.put("opts",new JSONObject().put("startMs",5000)), 2);
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.prepare", a.put("opts",new JSONObject().put("startMs",-1)), 2));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.prepare", a.put("opts",new JSONObject().put("startMs",31536000001L)), 2));
    }
    @Test public void clipboardRequiresExplicitBoundedBackupText() throws Exception {
        PortRules.validate("backup.copy",new JSONObject().put("text","synthetic"),1);
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("backup.copy",new JSONObject().put("text","synthetic"),0));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("backup.copy",new JSONObject().put("text","é".repeat(PortRules.TEXT_LIMIT / 2 + 1)),1));
    }
    @Test public void bridgeCommandsRequireKnownOperationsAndValidAcknowledgments() throws Exception {
        PortRules.validate("hello", new JSONObject(), 1);
        PortRules.validate("network.configure", new JSONObject().put("roots", new JSONArray().put("http://provider.example:80")), 0);
        PortRules.validate("player.prepare", new JSONObject().put("generation",1).put("url","https://provider.example/live"), 2);
        PortRules.validate("player.seek", new JSONObject().put("generation",1).put("ms",120000), 3);
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("intent.launch", new JSONObject(), 1));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("http", new JSONObject().put("url","https://host"), 0));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.play", new JSONObject().put("generation",0), 1));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.seek", new JSONObject().put("generation",1).put("ms",-1), 1));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.track", new JSONObject().put("generation",1).put("index",0).put("type","VIDEO"), 1));
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("player.mode", new JSONObject().put("generation",1).put("mode","arbitrary"), 1));
        PortRules.validate("backup.open", new JSONObject(), 1);
        PortRules.validate("backup.save", new JSONObject().put("text","{}"), 1);
        assertThrows(IllegalArgumentException.class, () -> PortRules.validate("backup.save", new JSONObject().put("text","a".repeat(PortRules.TEXT_LIMIT+1)), 1));
    }
}
