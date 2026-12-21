package com.rohanw.pdfeditor.syncthing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DeviceRegistryTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun roundTripsPerDeviceWithoutConflicts() {
        val vault = tmp.newFolder("vault")
        val phone = DeviceRegistry.Record(
            id = "satchel:ABCDEFG",
            name = "Pixel 7 Pro",
            kind = "phone",
            app = "satchel",
            platform = "android",
            lastSeen = "2026-12-21T19:00:00Z",
            channels = listOf("syncthing", "online-copy"),
            syncthingId = "ABCDEFG-1234567",
        )
        val tablet = DeviceRegistry.Record(
            id = "kula-desk:ZYXWVUT",
            name = "Galaxy Tab",
            kind = "tablet",
            app = "kula-desk",
            platform = "android",
            lastSeen = "2026-12-21T19:05:00Z",
            channels = listOf("syncthing"),
            syncthingId = "ZYXWVUT-7654321",
        )

        assertTrue(DeviceRegistry.writeDevice(vault, phone))
        assertTrue(DeviceRegistry.writeDevice(vault, tablet))

        val loaded = DeviceRegistry.readAll(vault)
        assertEquals(2, loaded.size)
        // Sorted newest lastSeen first.
        assertEquals("kula-desk:ZYXWVUT", loaded[0].id)
        assertEquals("satchel:ABCDEFG", loaded[1].id)
        assertEquals(listOf("syncthing", "online-copy"), loaded[1].channels)
        assertEquals("ABCDEFG-1234567", loaded[1].syncthingId)

        val raw = DeviceRegistry.fileFor(vault, phone.id).readText()
        assertNotNull(DeviceRegistry.parse(raw))
        assertTrue(raw.contains("\"schema\": \"kula-device-v1\""))
    }
}
