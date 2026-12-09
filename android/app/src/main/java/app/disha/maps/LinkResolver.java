package app.disha.maps;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Follows a short map link (maps.app.goo.gl) through its redirects to learn which place it names.
 * Only the redirect headers are read; no page is downloaded. Call it off the main thread.
 */
final class LinkResolver {
    private static final String UA =
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
    private static final int MAX_HOPS = 6;

    private LinkResolver() { }

    /** A Disha address for the place the link leads to, or null if it could not be worked out. */
    static String follow(String shortUrl, String hint) {
        String current = shortUrl;
        for (int hop = 0; hop < MAX_HOPS; hop++) {
            HttpURLConnection c = null;
            try {
                URL u = new URL(current);
                if (!"https".equals(u.getProtocol())) {
                    return null;
                }
                c = (HttpURLConnection) u.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(5000);
                c.setReadTimeout(5000);
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Accept-Language", "en");
                int code = c.getResponseCode();
                if (code < 300 || code >= 400) {
                    return null;
                }
                String location = c.getHeaderField("Location");
                if (location == null || location.isEmpty()) {
                    return null;
                }
                String next = new URL(u, location).toString();
                String parsed = LinkParser.fromUrl(next, hint);
                if (parsed != null) {
                    return parsed;
                }
                current = next;
            } catch (IOException | RuntimeException e) {
                return null;
            } finally {
                if (c != null) {
                    c.disconnect();
                }
            }
        }
        return null;
    }
}
