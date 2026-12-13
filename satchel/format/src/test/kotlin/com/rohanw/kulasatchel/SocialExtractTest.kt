package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.SocialExtract
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SocialExtractTest {
    @Test
    fun platforms() {
        assertEquals("youtube", SocialExtract.platformOf("https://youtu.be/abc123XYZ_-"))
        assertEquals("youtube", SocialExtract.platformOf("https://www.youtube.com/shorts/abc123XYZ_-"))
        assertEquals("instagram", SocialExtract.platformOf("https://www.instagram.com/reel/Cxyz/"))
        assertEquals("x", SocialExtract.platformOf("https://x.com/u/status/1"))
        assertEquals("other", SocialExtract.platformOf("https://example.com/a"))
    }

    @Test
    fun youtubeIds() {
        assertEquals("abc123XYZ_-", SocialExtract.youtubeId("https://youtu.be/abc123XYZ_-?si=1"))
        assertEquals("abc123XYZ_-", SocialExtract.youtubeId("https://www.youtube.com/shorts/abc123XYZ_-"))
        assertEquals("dQw4w9WgXcQ", SocialExtract.youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5"))
    }

    @Test
    fun playerResponseAndCaptions() {
        val html = """..."videoDetails":{"videoId":"abc","title":"Easy \"pasta\"","shortDescription":"2 cups flour\n1 egg","author":"Chef"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc&lang=en","name":{}}]}}"""
        val post = SocialExtract.parseYoutubePlayer(html, "abc")!!
        assertEquals("Easy \"pasta\"", post.title)
        assertEquals("2 cups flour\n1 egg", post.description)
        assertEquals("Chef", post.author)
        assertEquals("https://www.youtube.com/api/timedtext?v=abc&lang=en", SocialExtract.captionTrackUrl(html))
        val xml = """<transcript><text start="0" dur="2">Boil the water</text><text start="2" dur="2">it&amp;#39;s easy</text></transcript>"""
        assertEquals("Boil the water it's easy", SocialExtract.parseCaptionXml(xml))
    }

    @Test
    fun instagramCaptionIsExtracted() {
        val og = "1,234 likes, 56 comments - chef on May 1, 2024: \"Best ramen in Tokyo: Ichiran, Afuri\"."
        assertEquals("Best ramen in Tokyo: Ichiran, Afuri", SocialExtract.instagramCaption(og))
        assertTrue(SocialExtract.userPrompt(SocialExtract.Post("instagram", description = "hi")).contains("hi"))
    }

    @Test
    fun tweetAndInstagramEmbedText() {
        val html = "<blockquote class=\"twitter-tweet\"><p lang=\"en\" dir=\"ltr\">Try Joe&#39;s Pizza<br>and Lucali <a href=\"https://t.co/x\">t.co/x</a></p>&mdash; A (@a)</blockquote>"
        assertEquals("Try Joe's Pizza\nand Lucali t.co/x", SocialExtract.tweetTextFromOembedHtml(html))
        val ig = "<div class=\"Caption\"><a class=\"CaptionUsername\" href=\"/u/\">u</a><br />Best tacos: Taqueria A, Taqueria B<div class=\"CaptionComments\">"
        assertEquals("Best tacos: Taqueria A, Taqueria B", SocialExtract.instagramEmbedCaption(ig))
    }

    @Test
    fun vttBecomesPlainText() {
        val vtt = "WEBVTT\nKind: captions\nLanguage: en\n\n00:00:00.000 --> 00:00:02.000\nadd two <c>cups</c> flour\n\n00:00:02.000 --> 00:00:04.000\nadd two cups flour\nthen one egg\n"
        assertEquals("add two cups flour then one egg", SocialExtract.parseVtt(vtt))
    }
}

class SocialCleanupTest {
    @Test
    fun decodesNumericEntities() {
        assertEquals("⚜️✨ #a", com.rohanw.kulasatchel.vault.HtmlEntities.decode("&#x269c;&#xfe0f;&#x2728; #a"))
        assertEquals("a & b \"c\" 🫶", com.rohanw.kulasatchel.vault.HtmlEntities.decode("a &amp; b &quot;c&quot; &#x1faf6;"))
    }

    @Test
    fun titleIsCleanAndWordSafe() {
        val post = SocialExtract.Post(
            "instagram",
            title = "Erin Cain on Instagram: \"New Orleans must see and do for first timers &#x269c;&#xfe0f;&#x2728; #neworleans #neworleanstravel\"",
        )
        val t = SocialExtract.cleanTitle(post)
        assertEquals("New Orleans must see and do for first timers ⚜️✨", t)
        val long = SocialExtract.cleanTitle(SocialExtract.Post("x", title = "word ".repeat(40)), 30)
        assertTrue(long.endsWith("…") && !long.contains("wor…"))
    }
}
