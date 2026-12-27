package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.memo.MemoRules
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The phone files every sample memo exactly as the laptop does (tests/memo-rules-tests.mjs writes the fixture). */
class MemoRulesTest {
    private fun titles(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it).getString("title") }

    @Test
    fun filesLikeTheLaptop() {
        val fx = JSONObject(javaClass.classLoader!!.getResourceAsStream("contracts/memo-rules.json")!!.bufferedReader().use { it.readText() })
        val ctx = fx.getJSONObject("ctx")
        val today = ctx.getString("today")
        val rows = fx.getJSONArray("rows")
        for (n in 0 until rows.length()) {
            val row = rows.getJSONObject(n)
            val memo = row.getString("memo")
            val got = MemoRules.file(memo, today, titles(ctx.getJSONArray("cards")), titles(ctx.getJSONArray("notes")))
            val want = row.getJSONArray("parts")
            assertEquals(memo, want.length(), got.size)
            for ((i, p) in got.withIndex()) {
                val w = want.getJSONObject(i)
                val options = w.getJSONArray("options").let { a -> (0 until a.length()).map { a.getJSONObject(it) }.map { MemoRules.Option(it.getString("label"), it.getString("to"), it.getString("target")) } }
                val expected = MemoRules.Piece(w.getString("text"), w.getString("to"), w.getString("title"), w.getString("due"), w.getString("at"), w.getString("target"), w.getBoolean("isNew"), w.getString("ask"), options, w.getString("who"), w.getString("url"))
                assertEquals(memo, expected, p)
                assertEquals(memo, row.getJSONArray("help").getString(i), MemoRules.helpFor(p))
                assertEquals(memo, row.getJSONArray("tags").getString(i), MemoRules.tagOf(p, today).let { "${it.first}|${it.second}" })
            }
        }
    }
}
