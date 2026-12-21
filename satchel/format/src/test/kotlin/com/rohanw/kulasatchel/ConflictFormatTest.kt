package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.ConflictFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConflictFormatTest {
    @Test
    fun parsesMarkdownConflict() {
        val name = "Lecture 3 - Renal.sync-conflict-20261221-143012-ABCDEFG.md"
        assertTrue(ConflictFormat.isConflictFile(name))
        assertEquals("Lecture 3 - Renal.md", ConflictFormat.originalNameOf(name))
        assertEquals("ABCDEFG", ConflictFormat.extractDeviceHint(name))
        assertEquals("2026-12-21 14:30:12", ConflictFormat.extractTimestamp(name))
        assertEquals("Lecture 3 - Renal (from ABCDEFG).md", ConflictFormat.keepBothName(name))
    }

    @Test
    fun parsesPdfAndMultiDotNames() {
        val pdf = "v1.2.slides.sync-conflict-20261221-090500-ZYX9876.pdf"
        assertEquals("v1.2.slides.pdf", ConflictFormat.originalNameOf(pdf))
        assertEquals("ZYX9876", ConflictFormat.extractDeviceHint(pdf))
        assertEquals("v1.2.slides (from ZYX9876).pdf", ConflictFormat.keepBothName(pdf))
    }

    @Test
    fun handlesNormalAndExtensionlessFiles() {
        assertFalse(ConflictFormat.isConflictFile("Normal note.md"))
        assertNull(ConflictFormat.parse("Normal note.md"))
        val noExt = "README.sync-conflict-20261221-010203-DEV1234"
        assertEquals("README", ConflictFormat.originalNameOf(noExt))
        assertEquals("README (from DEV1234)", ConflictFormat.keepBothName(noExt))
    }
}
