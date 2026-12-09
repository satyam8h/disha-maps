import app.disha.maps.LinkParser;
import app.disha.maps.LinkParser.Result;

/**
 * Checks LinkParser without Android or a test framework:
 *   javac -d /tmp/lp android/app/src/main/java/app/disha/maps/LinkParser.java android/tools/LinkParserCheck.java
 *   java -cp /tmp/lp LinkParserCheck
 * The GitHub workflow runs this before building the APK.
 */
public class LinkParserCheck {
    static final String B = LinkParser.BASE;
    static int failures = 0;
    static int count = 0;

    static void eq(String name, Object want, Object got) {
        count++;
        boolean ok = want == null ? got == null : want.equals(got);
        if (!ok) {
            failures++;
            System.out.println("FAIL " + name + "\n   want: " + want + "\n   got:  " + got);
        }
    }

    static String url(Result r) { return r.url; }

    public static void main(String[] args) {
        // ---- geo: links
        eq("geo plain", B + "?ll=12.9716,77.5946&z=17", url(LinkParser.fromGeoUri("geo:12.9716,77.5946")));
        eq("geo with zoom", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromGeoUri("geo:12.97,77.59?z=15")));
        eq("geo uncertainty", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromGeoUri("geo:12.97,77.59;u=35")));
        eq("geo labelled", B + "?ll=12.9716,77.5946&z=17&name=Cubbon%20Park", url(LinkParser.fromGeoUri("geo:0,0?q=12.9716,77.5946(Cubbon%20Park)")));
        eq("geo address", B + "?q=1600%20Amphitheatre%20Parkway", url(LinkParser.fromGeoUri("geo:0,0?q=1600+Amphitheatre+Parkway")));
        eq("geo nowhere", true, LinkParser.fromGeoUri("geo:0,0").isNone());
        eq("geo not geo", true, LinkParser.fromGeoUri("https://x.y").isNone());
        eq("geo uppercase scheme", B + "?ll=1.5,2.5&z=17", url(LinkParser.fromGeoUri("GEO:1.5,2.5")));
        eq("geo southern west", B + "?ll=-33.8688,-151.2093&z=17", url(LinkParser.fromGeoUri("geo:-33.8688,-151.2093")));

        // ---- Google Maps
        eq("google place exact point", B + "?ll=12.9779,77.5952&z=17&name=Cubbon%20Park",
                LinkParser.fromUrl("https://www.google.com/maps/place/Cubbon+Park/@12.9763,77.5929,17z/data=!3m1!4b1!4m6!3m5!1s0x3bae1670c9b44e6d:0xf8dfc3e8517e4fe0!8m2!3d12.9779!4d77.5952!16zL20vMDFfZ2t0", null));
        eq("google viewport only", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://www.google.com/maps/@12.9716,77.5946,15z", null));
        eq("google ?q coordinates", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://maps.google.com/?q=12.9716,77.5946", null));
        eq("google ?q loc:", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://maps.google.com/maps?q=loc:12.9716,77.5946&z=17", null));
        eq("google ?q with &entry", B + "?ll=12.97,77.59&z=17", LinkParser.fromUrl("https://maps.google.com/?q=12.97,77.59&entry=gps&shh=x", null));
        eq("google search api name", B + "?q=Cubbon%20Park", LinkParser.fromUrl("https://www.google.com/maps/search/?api=1&query=Cubbon+Park", null));
        eq("google search api coords", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://www.google.com/maps/search/?api=1&query=12.9716%2C77.5946", null));
        eq("google dir destination", B + "?q=Lalbagh%20Botanical%20Garden", LinkParser.fromUrl("https://www.google.com/maps/dir/?api=1&destination=Lalbagh+Botanical+Garden", null));
        eq("google dir path", B + "?q=Lalbagh", LinkParser.fromUrl("https://www.google.com/maps/dir/MG+Road/Lalbagh/@12.95,77.59,13z/data=!4m2", null));
        eq("google india domain", B + "?ll=12.95,77.58&z=17&name=Lalbagh", LinkParser.fromUrl("https://www.google.co.in/maps/place/Lalbagh/@12.95,77.58,15z", null));
        eq("google place without coordinates", B + "?q=Lalbagh", LinkParser.fromUrl("https://www.google.com/maps/place/Lalbagh", null));
        eq("google text q beats viewport", B + "?q=Cubbon%20Park", LinkParser.fromUrl("https://www.google.com/maps?q=Cubbon+Park&ll=12.97,77.59", null));
        eq("google place_id only", null, LinkParser.fromUrl("https://www.google.com/maps/place/?q=place_id:ChIJabc", null));
        eq("google hindi name", B + "?ll=12.95,77.58&z=17&name=%E0%A4%B2%E0%A4%BE%E0%A4%B2%E0%A4%AC%E0%A4%BE%E0%A4%97",
                LinkParser.fromUrl("https://www.google.com/maps/place/%E0%A4%B2%E0%A4%BE%E0%A4%B2%E0%A4%AC%E0%A4%BE%E0%A4%97/@12.95,77.58,15z", null));
        eq("google name with symbols", B + "?ll=12.9,77.5&z=17&name=Caf%C3%A9%20%26%20Bar", LinkParser.fromUrl("https://www.google.com/maps/place/Caf%C3%A9+%26+Bar/@12.9,77.5,17z", null));
        eq("google consent hop", B + "?ll=12.97,77.59&z=17&name=Cubbon%20Park",
                LinkParser.fromUrl("https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FCubbon%2BPark%2F%4012.97%2C77.59%2C17z&gl=DE&m=0", null));
        eq("google upper case host", B + "?ll=12.9,77.5&z=17", LinkParser.fromUrl("HTTPS://WWW.GOOGLE.COM/maps/@12.9,77.5,10z", null));
        eq("lookalike host", null, LinkParser.fromUrl("https://google.com.evil.com/maps/@12.9,77.5,10z", null));
        eq("other site same path", null, LinkParser.fromUrl("https://notgoogle.com/maps/@12.9,77.5,10z", null));
        eq("google but not maps", null, LinkParser.fromUrl("https://www.google.com/search?q=12.9,77.5", null));
        eq("not a link", null, LinkParser.fromUrl("hello", null));
        eq("hint used when link has no name", B + "?ll=12.97,77.59&z=17&name=Home", LinkParser.fromUrl("https://maps.google.com/?q=12.97,77.59", "Home"));

        // ---- other services
        eq("apple ll+q", B + "?ll=12.9716,77.5946&z=17&name=Cubbon%20Park", LinkParser.fromUrl("https://maps.apple.com/?ll=12.9716,77.5946&q=Cubbon%20Park", null));
        eq("apple address", B + "?q=MG%20Road%2C%20Bengaluru", LinkParser.fromUrl("https://maps.apple.com/?address=MG%20Road,%20Bengaluru", null));
        eq("osm fragment", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://www.openstreetmap.org/#map=17/12.9716/77.5946", null));
        eq("osm marker", B + "?ll=12.97,77.59&z=17", LinkParser.fromUrl("https://www.openstreetmap.org/?mlat=12.97&mlon=77.59#map=16/12.5/77.1", null));
        eq("osm object page", null, LinkParser.fromUrl("https://www.openstreetmap.org/node/12345", null));
        eq("waze", B + "?ll=12.9716,77.5946&z=17", LinkParser.fromUrl("https://waze.com/ul?ll=12.9716,77.5946&navigate=yes", null));

        // ---- short links
        eq("short maps.app.goo.gl", true, LinkParser.isShortLink("https://maps.app.goo.gl/AbCdEf123"));
        eq("short goo.gl/maps", true, LinkParser.isShortLink("https://goo.gl/maps/AbCd"));
        eq("goo.gl other", false, LinkParser.isShortLink("https://goo.gl/other"));
        eq("google not short", false, LinkParser.isShortLink("https://www.google.com/maps/@1,2,3z"));
        eq("short is not parsed offline", null, LinkParser.fromUrl("https://maps.app.goo.gl/AbCdEf123", null));

        // ---- shared text
        Result wa = LinkParser.fromText("Cubbon Park\nKasturba Rd, Bengaluru\nhttps://maps.google.com/?q=12.9779,77.5952");
        eq("whatsapp place", B + "?ll=12.9779,77.5952&z=17&name=Cubbon%20Park", wa.url);
        eq("whatsapp pin", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromText("https://maps.google.com/?q=12.97,77.59")));
        Result sh = LinkParser.fromText("Cubbon Park\nhttps://maps.app.goo.gl/AbCdEf123");
        eq("share short url", null, sh.url);
        eq("share short resolve", "https://maps.app.goo.gl/AbCdEf123", sh.resolve);
        eq("share short hint", "Cubbon Park", sh.hint);
        eq("share short trailing dot", "https://maps.app.goo.gl/AbC", LinkParser.fromText("See https://maps.app.goo.gl/AbC.").resolve);
        eq("share short in brackets", "https://maps.app.goo.gl/AbC", LinkParser.fromText("(https://maps.app.goo.gl/AbC)").resolve);
        eq("direct link wins over short", B + "?ll=12.9,77.5&z=17", url(LinkParser.fromText("https://maps.app.goo.gl/x and https://maps.google.com/?q=12.9,77.5")));
        eq("coords in a sentence", B + "?ll=12.9716,77.5946&z=17", url(LinkParser.fromText("I'm at 12.9716, 77.5946 come here")));
        eq("coords with degrees", B + "?ll=12.9716,77.5946&z=17", url(LinkParser.fromText("12.9716° N, 77.5946° E")));
        eq("coords south west", B + "?ll=-12.9716,-77.5946&z=17", url(LinkParser.fromText("12.9716 S, 77.5946 W")));
        eq("coords space separated", B + "?ll=12.9716,77.5946&z=17", url(LinkParser.fromText("12.9716 77.5946")));
        eq("out of range coords fall back to words", B + "?q=95.5%2C%20200.1", url(LinkParser.fromText("95.5, 200.1")));
        eq("an address", B + "?q=12%20MG%20Road%2C%20Bengaluru%20560001", url(LinkParser.fromText("12 MG Road\nBengaluru 560001")));
        eq("a place name", B + "?q=Lalbagh", url(LinkParser.fromText("  Lalbagh  ")));
        eq("some other website", true, LinkParser.fromText("Check this https://example.com/page").isNone());
        eq("a long message", true, LinkParser.fromText("x".repeat(170)).isNone());
        eq("blank", true, LinkParser.fromText("   ").isNone());
        eq("null", true, LinkParser.fromText(null).isNone());
        eq("hint ends with colon", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromText("Check this out:\nhttps://maps.google.com/?q=12.97,77.59")));
        eq("hint with exclamation", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromText("Look at this place!\nhttps://maps.google.com/?q=12.97,77.59")));
        eq("hint too long", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromText("This is a very long first line that is surely not a place name at all\nhttps://maps.google.com/?q=12.97,77.59")));
        eq("hint with a link in it", B + "?ll=12.97,77.59&z=17", url(LinkParser.fromText("http://a.b\nhttps://maps.google.com/?q=12.97,77.59")));
        eq("long name is cut", B + "?ll=1.5,2.5&z=17&name=" + "a".repeat(120), LinkParser.dishaUrl(1.5, 2.5, "a".repeat(200)));
        eq("coordinate formatting", B + "?ll=12,77.123457&z=17", LinkParser.dishaUrl(12.0, 77.123456789, null));
        eq("null island is not a place", true, LinkParser.fromGeoUri("geo:0,0?q=0,0").url.contains("?q=") || LinkParser.fromGeoUri("geo:0,0?q=0,0").isNone());

        System.out.println(count + " checks, " + failures + " failed");
        if (failures > 0) {
            System.exit(1);
        }
    }
}
