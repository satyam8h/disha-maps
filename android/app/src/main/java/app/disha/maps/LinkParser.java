package app.disha.maps;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns what other apps hand to Disha (a shared message, a geo: link, a map link from another
 * service) into a Disha address the web app understands: ?ll=lat,lon&amp;name=... or ?q=...
 *
 * Pure Java with no Android classes, so it can be checked on a laptop (android/tools/LinkParserCheck.java).
 * It never makes a network call; short links are reported back so the caller can follow them.
 */
public final class LinkParser {
    public static final String BASE = "https://satyam8h.github.io/disha-maps/";

    private LinkParser() { }

    /** The outcome: open url now, or follow resolve first, or there was nothing to open. */
    public static final class Result {
        public static final Result NONE = new Result(null, null, null);
        /** Disha address to open, or null. */
        public final String url;
        /** A short link (maps.app.goo.gl) that has to be followed to learn the place, or null. */
        public final String resolve;
        /** A place name found next to the link in the shared text, or null. */
        public final String hint;

        Result(String url, String resolve, String hint) {
            this.url = url;
            this.resolve = resolve;
            this.hint = hint;
        }

        public boolean isNone() {
            return url == null && resolve == null;
        }
    }

    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE);
    private static final Pattern PARTS = Pattern.compile(
            "^(https?)://([^/?#]+)([^?#]*)(?:\\?([^#]*))?(?:#(.*))?$", Pattern.CASE_INSENSITIVE);
    private static final Pattern COORD = Pattern.compile(
            "^\\s*(?:loc:)?\\s*(-?\\d{1,2}(?:\\.\\d+)?)\\s*,\\s*(-?\\d{1,3}(?:\\.\\d+)?)\\s*(?:\\((.*)\\))?\\s*$",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern DATA_COORD = Pattern.compile("!3d(-?\\d{1,2}(?:\\.\\d+)?)!4d(-?\\d{1,3}(?:\\.\\d+)?)");
    private static final Pattern AT_COORD = Pattern.compile("@(-?\\d{1,2}(?:\\.\\d+)?),(-?\\d{1,3}(?:\\.\\d+)?)");
    private static final Pattern TEXT_COORD = Pattern.compile(
            "(?<![\\d.])(-?\\d{1,2}\\.\\d+)\\s*°?\\s*([NSns])?\\s*[,;/ ]\\s*(-?\\d{1,3}\\.\\d+)\\s*°?\\s*([EWew])?(?!\\d)");
    private static final Pattern OSM_FRAG = Pattern.compile("map=\\d+(?:\\.\\d+)?/(-?\\d+(?:\\.\\d+)?)/(-?\\d+(?:\\.\\d+)?)");
    private static final Pattern GOOGLE_HOST = Pattern.compile("^(maps\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?$");

    private static final class Coord {
        final double lat;
        final double lon;
        final String label;

        Coord(double lat, double lon, String label) {
            this.lat = lat;
            this.lon = lon;
            this.label = label;
        }
    }

    // ---------------------------------------------------------------------------------------------
    // entry points

    /** Find a place in shared text: a map link, written-out coordinates, or a short address. */
    public static Result fromText(String text) {
        if (text == null) {
            return Result.NONE;
        }
        String t = text.trim();
        if (t.isEmpty() || t.length() > 4000) {
            return Result.NONE;
        }
        Matcher m = URL.matcher(t);
        String shortUrl = null;
        String shortHint = null;
        boolean anyUrl = false;
        while (m.find()) {
            anyUrl = true;
            String url = trimUrl(m.group());
            String hint = hintBefore(t, m.start());
            String direct = fromUrl(url, hint);
            if (direct != null) {
                return new Result(direct, null, hint);
            }
            if (shortUrl == null && isShortLink(url)) {
                shortUrl = url;
                shortHint = hint;
            }
        }
        if (shortUrl != null) {
            return new Result(null, shortUrl, shortHint);
        }
        if (anyUrl) {
            return Result.NONE; // a link to something that is not a place: leave it alone
        }
        Matcher c = TEXT_COORD.matcher(t);
        while (c.find()) {
            double lat = Double.parseDouble(c.group(1));
            double lon = Double.parseDouble(c.group(3));
            if (c.group(2) != null && c.group(2).equalsIgnoreCase("S")) {
                lat = -Math.abs(lat);
            }
            if (c.group(4) != null && c.group(4).equalsIgnoreCase("W")) {
                lon = -Math.abs(lon);
            }
            if (valid(lat, lon)) {
                return new Result(dishaUrl(lat, lon, null), null, null);
            }
        }
        // a short address or place name typed into another app
        String oneLine = t.replaceAll("\\s*[\\r\\n]+\\s*", ", ");
        if (oneLine.length() <= 160) {
            return new Result(dishaSearch(oneLine), null, null);
        }
        return Result.NONE;
    }

    /** A geo: link, in the forms Android apps use. */
    public static Result fromGeoUri(String geo) {
        if (geo == null || !geo.regionMatches(true, 0, "geo:", 0, 4)) {
            return Result.NONE;
        }
        String rest = geo.substring(4);
        String query = null;
        int qi = rest.indexOf('?');
        if (qi >= 0) {
            query = rest.substring(qi + 1);
            rest = rest.substring(0, qi);
        }
        int semi = rest.indexOf(';');
        if (semi >= 0) {
            rest = rest.substring(0, semi); // ;u=... is just how sure the sender is
        }
        Coord base = parseCoord(rest);
        String q = params(query).get("q");
        if (q != null && !q.trim().isEmpty()) {
            Coord c = parseCoord(q);
            if (c != null) {
                return direct(dishaUrl(c.lat, c.lon, c.label));
            }
            return direct(dishaSearch(q.trim()));
        }
        if (base != null) {
            return direct(dishaUrl(base.lat, base.lon, base.label));
        }
        return Result.NONE;
    }

    /** True for links that only tell us the place after a redirect (Google's short links). */
    public static boolean isShortLink(String url) {
        Matcher m = PARTS.matcher(url == null ? "" : url.trim());
        if (!m.matches()) {
            return false;
        }
        String host = hostOf(m.group(2));
        String path = m.group(3) == null ? "" : m.group(3);
        return host.equals("maps.app.goo.gl") || (host.equals("goo.gl") && path.startsWith("/maps"));
    }

    /** A Disha address for a map link we can read without the network, or null. */
    public static String fromUrl(String url, String hint) {
        return fromUrl(url, hint, 0);
    }

    // ---------------------------------------------------------------------------------------------
    // building Disha addresses

    public static String dishaUrl(double lat, double lon, String name) {
        StringBuilder sb = new StringBuilder(BASE).append("?ll=").append(num(lat)).append(',').append(num(lon)).append("&z=17");
        if (name != null && !name.trim().isEmpty()) {
            sb.append("&name=").append(enc(cut(name.trim(), 120)));
        }
        return sb.toString();
    }

    public static String dishaSearch(String q) {
        return BASE + "?q=" + enc(cut(q.trim(), 200));
    }

    // ---------------------------------------------------------------------------------------------
    // reading other services' links

    private static String fromUrl(String url, String hint, int depth) {
        if (url == null || depth > 2) {
            return null;
        }
        Matcher m = PARTS.matcher(url.trim());
        if (!m.matches()) {
            return null;
        }
        String host = hostOf(m.group(2));
        String path = m.group(3) == null ? "" : m.group(3);
        Map<String, String> q = params(m.group(4));
        String frag = m.group(5);

        if (GOOGLE_HOST.matcher(host).matches() && (host.startsWith("maps.") || path.startsWith("/maps"))) {
            return google(url, path, q, hint);
        }
        if (host.equals("consent.google.com") || host.equals("consent.youtube.com")) {
            String next = q.get("continue");
            return next == null ? null : fromUrl(next, hint, depth + 1);
        }
        if (host.equals("maps.apple.com")) {
            return apple(q, hint);
        }
        if (host.equals("openstreetmap.org")) {
            return osm(q, frag, hint);
        }
        if (host.equals("waze.com") || host.equals("ul.waze.com")) {
            return waze(q, hint);
        }
        return null;
    }

    private static String google(String url, String path, Map<String, String> q, String hint) {
        String[] segs = path.split("/");
        String name = null;
        String search = null;
        String dest = null;
        for (int i = 0; i < segs.length; i++) {
            String s = segs[i];
            if (s.equals("place") && i + 1 < segs.length) {
                String v = decodeSeg(segs[i + 1]);
                if (v != null && !v.startsWith("@") && parseCoord(v) == null) {
                    name = v;
                }
            } else if (s.equals("search") && i + 1 < segs.length) {
                search = decodeSeg(segs[i + 1]);
            } else if (s.equals("dir")) {
                for (int j = i + 1; j < segs.length; j++) {
                    String v = segs[j];
                    if (!v.isEmpty() && !v.startsWith("@") && !v.startsWith("data=")) {
                        dest = decodeSeg(v);
                    }
                }
            }
        }
        Matcher exact = DATA_COORD.matcher(url);
        if (exact.find()) {
            double lat = Double.parseDouble(exact.group(1));
            double lon = Double.parseDouble(exact.group(2));
            if (valid(lat, lon)) {
                return dishaUrl(lat, lon, name != null ? name : hint);
            }
        }
        String[] keys = {"q", "query", "destination", "daddr"};
        for (String k : keys) {
            String v = q.get(k);
            if (v != null && !v.trim().isEmpty()) {
                String r = fromQueryValue(v, hint);
                if (r != null) {
                    return r;
                }
            }
        }
        Coord at = null;
        Matcher a = AT_COORD.matcher(path);
        if (a.find()) {
            double lat = Double.parseDouble(a.group(1));
            double lon = Double.parseDouble(a.group(2));
            if (valid(lat, lon)) {
                at = new Coord(lat, lon, null);
            }
        }
        if (name != null) {
            return at != null ? dishaUrl(at.lat, at.lon, name) : dishaSearch(name);
        }
        if (search != null) {
            String r = fromQueryValue(search, hint);
            if (r != null) {
                return r;
            }
        }
        if (dest != null) {
            String r = fromQueryValue(dest, hint);
            if (r != null) {
                return r;
            }
        }
        String ll = q.get("ll");
        if (ll == null) {
            ll = q.get("center");
        }
        Coord c = ll == null ? null : parseCoord(ll);
        if (c != null) {
            return dishaUrl(c.lat, c.lon, hint);
        }
        if (at != null) {
            return dishaUrl(at.lat, at.lon, hint);
        }
        return null;
    }

    /** A q= style value: coordinates (maybe with a label), or words to search for. */
    private static String fromQueryValue(String v, String hint) {
        String s = v.trim();
        if (s.toLowerCase(Locale.ROOT).startsWith("place_id:")) {
            return null; // an id we cannot look up
        }
        Coord c = parseCoord(s);
        if (c != null) {
            return dishaUrl(c.lat, c.lon, c.label != null ? c.label : hint);
        }
        return dishaSearch(s);
    }

    private static String apple(Map<String, String> q, String hint) {
        String ll = q.get("ll");
        if (ll == null) {
            ll = q.get("coordinate");
        }
        Coord c = ll == null ? null : parseCoord(ll);
        String words = q.get("q");
        if (words == null) {
            words = q.get("address");
        }
        if (words == null) {
            words = q.get("daddr");
        }
        if (c != null) {
            String name = words != null && parseCoord(words) == null ? words : hint;
            return dishaUrl(c.lat, c.lon, name);
        }
        if (words != null && !words.trim().isEmpty()) {
            return fromQueryValue(words, hint);
        }
        return null;
    }

    private static String osm(Map<String, String> q, String frag, String hint) {
        String lat = q.containsKey("mlat") ? q.get("mlat") : q.get("lat");
        String lon = q.containsKey("mlon") ? q.get("mlon") : q.get("lon");
        if (lat != null && lon != null) {
            Coord c = parseCoord(lat + "," + lon);
            if (c != null) {
                return dishaUrl(c.lat, c.lon, hint);
            }
        }
        if (frag != null) {
            Matcher m = OSM_FRAG.matcher(frag);
            if (m.find()) {
                double a = Double.parseDouble(m.group(1));
                double b = Double.parseDouble(m.group(2));
                if (valid(a, b)) {
                    return dishaUrl(a, b, hint);
                }
            }
        }
        return null;
    }

    private static String waze(Map<String, String> q, String hint) {
        String ll = q.get("ll");
        Coord c = ll == null ? null : parseCoord(ll);
        if (c != null) {
            return dishaUrl(c.lat, c.lon, hint);
        }
        String words = q.get("q");
        if (words != null && !words.trim().isEmpty()) {
            return fromQueryValue(words, hint);
        }
        return null;
    }

    // ---------------------------------------------------------------------------------------------
    // small helpers

    private static Result direct(String url) {
        return new Result(url, null, null);
    }

    private static String hostOf(String authority) {
        String h = authority.toLowerCase(Locale.ROOT);
        int at = h.lastIndexOf('@');
        if (at >= 0) {
            h = h.substring(at + 1);
        }
        int colon = h.indexOf(':');
        if (colon >= 0) {
            h = h.substring(0, colon);
        }
        if (h.startsWith("www.")) {
            h = h.substring(4);
        }
        return h;
    }

    private static boolean valid(double lat, double lon) {
        return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat == 0 && lon == 0);
    }

    private static Coord parseCoord(String s) {
        if (s == null) {
            return null;
        }
        Matcher m = COORD.matcher(s);
        if (!m.matches()) {
            return null;
        }
        double lat = Double.parseDouble(m.group(1));
        double lon = Double.parseDouble(m.group(2));
        if (!valid(lat, lon)) {
            return null;
        }
        String label = m.group(3);
        return new Coord(lat, lon, label == null || label.trim().isEmpty() ? null : label.trim());
    }

    private static Map<String, String> params(String query) {
        Map<String, String> out = new HashMap<>();
        if (query == null || query.isEmpty()) {
            return out;
        }
        for (String pair : query.split("&")) {
            if (pair.isEmpty()) {
                continue;
            }
            int eq = pair.indexOf('=');
            String k = eq < 0 ? pair : pair.substring(0, eq);
            String v = eq < 0 ? "" : pair.substring(eq + 1);
            k = decode(k).toLowerCase(Locale.ROOT);
            if (!out.containsKey(k)) {
                out.put(k, decode(v));
            }
        }
        return out;
    }

    private static String decode(String s) {
        try {
            return URLDecoder.decode(s, "UTF-8");
        } catch (UnsupportedEncodingException | IllegalArgumentException e) {
            return s;
        }
    }

    private static String decodeSeg(String seg) {
        if (seg == null) {
            return null;
        }
        String v = decode(seg).trim();
        return v.isEmpty() ? null : v;
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (UnsupportedEncodingException e) {
            return "";
        }
    }

    private static String cut(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    private static String num(double v) {
        String s = String.format(Locale.ROOT, "%.6f", v);
        if (s.indexOf('.') >= 0) {
            s = s.replaceAll("0+$", "").replaceAll("\\.$", "");
        }
        return s;
    }

    /** Messages often glue punctuation to the end of a link. */
    private static String trimUrl(String u) {
        String s = u;
        while (!s.isEmpty() && ".,;:!?)]}".indexOf(s.charAt(s.length() - 1)) >= 0) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }

    /**
     * A place name written just before a link, as in "Cubbon Park" then the link on the next line.
     * Only a short first line without sentence punctuation counts; anything else is left unnamed
     * rather than risk labelling a pin with chatter.
     */
    private static String hintBefore(String text, int urlStart) {
        String before = text.substring(0, urlStart).trim();
        if (before.isEmpty()) {
            return null;
        }
        String[] lines = before.split("\\s*[\\r\\n]+\\s*");
        if (lines.length > 3) {
            return null;
        }
        String first = lines[0].trim();
        if (first.isEmpty() || first.length() > 60 || first.toLowerCase(Locale.ROOT).contains("http")) {
            return null;
        }
        char last = first.charAt(first.length() - 1);
        if (".!?:".indexOf(last) >= 0 || first.matches("[\\d\\s.,+-]+")) {
            return null;
        }
        return first;
    }
}
