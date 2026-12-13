package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.CaptureFormat
import com.rohanw.kulasatchel.vault.Routing
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RoutingTest {
    private val dests = Routing.merge(emptyList())
    private fun item(body: String, kind: String = "note", url: String = "", labels: List<String> = emptyList()) =
        CaptureFormat.parseCaptureItem(CaptureFormat.captureNoteText(body = body, kind = kind, url = url, labels = labels), "Inbox/x.md")

    @Test
    fun startersAppearUntilTheirNoteExists() {
        assertEquals(3, dests.size)
        val saved = Routing.parseDestination(
            "Destinations/Liked.md",
            "---\ntype: destination\naccepts: [link]\nentry: append-section\n---\n\n# Liked\n",
        )
        assertNotNull(saved)
        val merged = Routing.merge(listOf(saved!!))
        assertEquals(3, merged.size)
        assertTrue(merged.first { it.name == "Liked" }.exists)
    }

    @Test
    fun aNoteWithoutTypeDestinationIsNotOne() {
        assertEquals(null, Routing.parseDestination("Destinations/x.md", "---\ntype: note\n---\n"))
    }

    @Test
    fun entryLineLinksBackAndKeepsTheUrl() {
        val text = CaptureFormat.captureNoteText(body = "https://example.org/a", kind = "link", url = "https://example.org/a")
        val line = Routing.entryTextFor(dests.first { it.name == "Reading list" }, text, "Sorted/a.md", "2026-12-13")
        assertTrue(line.startsWith("- 2026-12-13 "))
        assertTrue(line.contains("https://example.org/a") && line.contains("[[Sorted/a]]"))
    }

    @Test
    fun newDestinationNoteRoundTrips() {
        val d = Routing.newDestination("Gift ideas")
        val back = Routing.parseDestination(d.rel, Routing.destinationNoteText(d, "2026-12-13"))
        assertEquals("Gift ideas", back!!.name)
        assertEquals(listOf("any"), back.accepts)
    }

    @Test
    fun checklistAndDatesSuggestTodos() {
        assertEquals("todo", Routing.suggest(item("- [ ] milk\n- [ ] eggs", kind = "list"), dests)[0].action)
        assertEquals("todo", Routing.suggest(item("call the bank tomorrow"), dests)[0].action)
    }

    @Test
    fun linksGoToReadingListAndSocialRecipesToLiked() {
        val plain = Routing.suggest(item("https://example.org/a", kind = "link", url = "https://example.org/a"), dests)
        assertEquals("Reading list", plain[0].label)
        val recipe = Routing.suggest(
            item("https://instagram.com/reel/x", kind = "link", url = "https://instagram.com/reel/x", labels = listOf("instagram", "recipe")),
            dests,
        )
        assertEquals("Liked", recipe[0].label)
        assertTrue(recipe.size <= 3 && recipe.all { it.reason.isNotBlank() })
    }

    @Test
    fun keepIsOnlyTheFallback() {
        val s = Routing.suggest(item("hmm"), emptyList())
        assertEquals(1, s.size)
        assertEquals("keep", s[0].action)
    }

    @Test
    fun approvedRulesComeFirstAndProposedOnesAreIgnored() {
        val rule = Routing.parseFilingRule(
            "Rules/Filing/a.md",
            "---\ntype: filing-rule\nstatus: approved\ntrait: \"host:youtube.com\"\naction: dest\ntarget: \"Liked\"\nexamples: 3\nrejects: 0\n---\n",
        )!!
        val yt = item("https://www.youtube.com/watch?v=1", kind = "link", url = "https://www.youtube.com/watch?v=1")
        val s = Routing.suggest(yt, dests, rules = listOf(rule))
        assertEquals("Liked", s[0].label)
        assertTrue(s[0].reason.contains("Your rule"))
        val proposed = rule.copy(status = "proposed")
        assertEquals("Reading list", Routing.suggest(yt, dests, rules = listOf(proposed))[0].label)
        val rejected = rule.copy(rejects = 4)
        assertEquals("Reading list", Routing.suggest(yt, dests, rules = listOf(rejected))[0].label)
    }

    @Test
    fun aRuleWhoseNoteIsGoneSuggestsNothing() {
        val rule = Routing.FilingRule("r", "label:recipe", "note", "Gone.md", "approved", 3, 0)
        val s = Routing.suggest(item("pasta", labels = listOf("recipe")), dests, noteRels = emptyList(), rules = listOf(rule))
        assertTrue(s.none { it.reason.startsWith("Your rule") })
    }
}
