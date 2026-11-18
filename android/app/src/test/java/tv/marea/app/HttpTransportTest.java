package tv.marea.app;

import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;

public final class HttpTransportTest {
    private MockWebServer server, other;
    private HttpTransport transport;
    private String root, second;
    private final BlockingQueue<JSONObject> replies = new LinkedBlockingQueue<>();
    private final CopyOnWriteArrayList<JSONObject> events = new CopyOnWriteArrayList<>();
    @Before public void start() throws Exception {
        server = new MockWebServer(); other = new MockWebServer(); server.start(); other.start();
        root = server.url("/").toString(); second = other.url("/").toString();
        transport = new HttpTransport(e -> { events.add(e); if (!e.optBoolean("progress")) replies.add(e); });
        transport.configure(new JSONArray().put(root).put(second));
    }
    @After public void close() throws Exception { transport.close(); server.shutdown(); other.shutdown(); }
    private JSONObject reply(int id) throws Exception {
        JSONObject r = replies.poll(6, TimeUnit.SECONDS);
        assertNotNull("Native request did not settle",r); assertEquals(id,r.getInt("id")); return r;
    }
    @Test public void bodyHeadersStatusContentTypeFinalUrlAndRealProgressSurviveRedirects() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location",second+"final"));
        other.enqueue(new MockResponse().addHeader("Content-Type","application/json; charset=utf-8").setBody("{\"ok\":true}"));
        transport.request(1,new JSONObject().put("url",root+"redirect").put("method","POST").put("body","secret body")
                .put("headers",new JSONObject().put("Authorization","secret").put("User-Agent","TestAgent")));
        JSONObject result = reply(1).getJSONObject("result");
        RecordedRequest request = other.takeRequest(3,TimeUnit.SECONDS); assertNotNull(request);
        assertEquals(200,result.getInt("status")); assertEquals(second+"final",result.getString("url"));
        assertEquals("application/json; charset=utf-8",result.getString("type")); assertEquals("{\"ok\":true}",result.getString("text"));
        assertEquals("GET",request.getMethod()); assertNull(request.getHeader("Authorization")); assertEquals("TestAgent",request.getHeader("User-Agent"));
        assertTrue(events.stream().anyMatch(e -> e.optBoolean("progress") && e.optInt("loaded")==11 && e.optInt("total")==11));
    }
    @Test public void postBodyIsUnchangedAtTheConfiguredOrigin() throws Exception {
        server.enqueue(new MockResponse().setBody("ok"));
        transport.request(2,new JSONObject().put("url",root+"post").put("method","POST").put("body","ñá{}")
                .put("headers",new JSONObject().put("Authorization","kept")));
        assertTrue(reply(2).has("result"));
        RecordedRequest r = server.takeRequest(3,TimeUnit.SECONDS); assertNotNull(r);
        assertEquals("ñá{}",r.getBody().readUtf8()); assertEquals("kept",r.getHeader("Authorization"));
    }
    @Test public void definitiveErrorsRemainHttpResults() throws Exception {
        for (int status : new int[]{401,403,404,405,503}) {
            server.enqueue(new MockResponse().setResponseCode(status).setBody("denied"));
            transport.request(status,new JSONObject().put("url",root+"status"+status));
            assertEquals(status,reply(status).getJSONObject("result").getInt("status"));
        }
    }
    @Test public void binarySignalReadsOnlyThePrefix() throws Exception {
        server.enqueue(new MockResponse().addHeader("Content-Type","video/mp2t").setBody(new Buffer().write(new byte[1024*1024])));
        transport.request(3,new JSONObject().put("url",root+"segment").put("binary",true));
        JSONObject r = reply(3).getJSONObject("result");
        assertEquals(200,r.getInt("status")); assertTrue(r.getInt("bytes")>0 && r.getInt("bytes")<=4096); assertEquals("",r.getString("text"));
    }
    @Test public void oversizedTextHasAnExplicitLimitError() throws Exception {
        server.enqueue(new MockResponse().setBody("a").setHeader("Content-Length",PortRules.RESPONSE_LIMIT+1));
        transport.request(4,new JSONObject().put("url",root+"large"));
        assertEquals("SIZE_LIMIT",reply(4).getJSONObject("error").getString("code"));
    }
    @Test public void catalogLargerThanTheOldTextLimitStillLoads() throws Exception {
        // Real VOD lists exceed the old 16 MiB cap; Tizen's XHR accepts them, so must Android.
        int oldCap = 16 * 1024 * 1024;
        server.enqueue(new MockResponse().setBody("a".repeat(oldCap + 1)));
        transport.request(9,new JSONObject().put("url",root+"vod"));
        JSONObject r = reply(9).getJSONObject("result");
        assertEquals(200,r.getInt("status")); assertEquals(oldCap+1,r.getInt("bytes"));
        String ref = r.getString("textRef");
        byte[] body = transport.takeBody(ref.substring(ref.indexOf("t=")+2));
        assertNotNull(body); assertEquals(oldCap+1,body.length);
    }
    @Test public void largeCatalogIsStreamedByReferenceNotEmbedded() throws Exception {
        int size = 1024 * 1024 + 1;
        server.enqueue(new MockResponse().setBody("a".repeat(size)));
        transport.request(10,new JSONObject().put("url",root+"big"));
        JSONObject r = reply(10).getJSONObject("result");
        assertEquals("",r.getString("text")); assertEquals(size,r.getInt("bytes"));
        String ref = r.getString("textRef");
        assertTrue(ref.startsWith(PortRules.ORIGIN+"/body?t="));
        String token = ref.substring(ref.indexOf("t=")+2);
        byte[] body = transport.takeBody(token);
        assertNotNull(body); assertEquals(size,body.length);
        assertNull("body must be single-use",transport.takeBody(token));
    }
    @Test public void abortSettlesOnceAndDropsLaterNetworkCallbacks() throws Exception {
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1), done = new CountDownLatch(1);
        server.setDispatcher(new Dispatcher() { @Override public MockResponse dispatch(RecordedRequest r) throws InterruptedException {
            entered.countDown();release.await(5,TimeUnit.SECONDS);done.countDown();return new MockResponse().setBody("ok");
        }});
        transport.request(5,new JSONObject().put("url",root+"blocked")); assertTrue(entered.await(3,TimeUnit.SECONDS));
        transport.abort(5); assertEquals("ABORTED",reply(5).getJSONObject("error").getString("code"));
        release.countDown();assertTrue(done.await(3,TimeUnit.SECONDS));
        assertEquals(1,events.stream().filter(e -> e.optInt("id")==5 && !e.optBoolean("progress")).count());
    }
    @Test public void timeoutIsDistinctFromNetworkFailure() throws Exception {
        server.enqueue(new MockResponse().setHeadersDelay(2,TimeUnit.SECONDS).setBody("ok"));
        transport.request(6,new JSONObject().put("url",root+"timeout").put("timeout",1000));
        assertEquals("TIMEOUT",reply(6).getJSONObject("error").getString("code"));
    }
    @Test public void privateRedirectsAndTlsDowngradesAreRejected() {
        assertThrows(java.io.IOException.class, () -> transport.redirectAllowed(root,"http://192.168.55.22/admin"));
        assertThrows(java.io.IOException.class, () -> transport.redirectAllowed("https://provider.example/a",root));
        assertThrows(IllegalArgumentException.class, () -> transport.require("https://unconfigured.example/a"));
    }
    @Test public void redirectsAreBounded() throws Exception {
        AtomicInteger hits = new AtomicInteger();
        server.setDispatcher(new Dispatcher() { @Override public MockResponse dispatch(RecordedRequest r) {
            hits.incrementAndGet();return new MockResponse().setResponseCode(302).addHeader("Location","/loop");
        }});
        transport.request(7,new JSONObject().put("url",root+"loop"));
        assertEquals("NETWORK",reply(7).getJSONObject("error").getString("code"));assertEquals(9,hits.get());
    }
    @Test public void changingProviderRootsCancelsInflightRequestsAndRevokesOldTrust() throws Exception {
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
        server.setDispatcher(new Dispatcher() { @Override public MockResponse dispatch(RecordedRequest r) throws InterruptedException {
            entered.countDown(); release.await(4,TimeUnit.SECONDS);return new MockResponse().setBody("ok");
        }});
        transport.request(8,new JSONObject().put("url",root+"old"));assertTrue(entered.await(3,TimeUnit.SECONDS));
        transport.configure(new JSONArray().put(second)); release.countDown();
        assertEquals("ABORTED",reply(8).getJSONObject("error").getString("code")); assertFalse(transport.permitted(root+"old"));
        assertTrue(transport.permitted(second+"new"));
    }
    @Test public void configuredHttpArtworkUsesTheBoundedTransport() throws Exception {
        server.enqueue(new MockResponse().addHeader("Content-Type","image/png").setBody(new Buffer().write(new byte[]{1,2,3})));
        HttpTransport.Result image = transport.artwork(root+"logo");
        assertEquals(200,image.status);assertEquals("image/png",image.type);assertArrayEquals(new byte[]{1,2,3},image.body);
    }
}
