package org.ko6lvm.agyremote.shared.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class AttachmentClassifierTest {
    @Test
    fun encodeBase64_matchesRfc4648Vectors() {
        val vectors = listOf(
            "" to "",
            "f" to "Zg==",
            "fo" to "Zm8=",
            "foo" to "Zm9v",
            "foob" to "Zm9vYg==",
            "fooba" to "Zm9vYmE=",
            "foobar" to "Zm9vYmFy",
        )
        for ((input, expected) in vectors) {
            assertEquals(expected, encodeBase64(input.encodeToByteArray()))
        }
    }

    @Test
    fun classifyAttachmentBytes_handlesImagesSvgTextBinaryAndSizeCap() {
        val png = classifyAttachmentBytes(
            name = "screen.png",
            mimeType = "application/octet-stream",
            bytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47),
        )
        assertNotNull(png)
        assertEquals("image", png.kind)
        assertEquals("image/png", png.mimeType)
        assertEquals("iVBORw==", png.data)
        assertNull(png.text)

        val svg = classifyAttachmentBytes(
            name = "diagram.svg",
            mimeType = "image/svg+xml",
            bytes = "<svg/>".encodeToByteArray(),
        )
        assertNotNull(svg)
        assertEquals("file", svg.kind)
        assertEquals("image/svg+xml", svg.mimeType)
        assertEquals("<svg/>", svg.text)
        assertNull(svg.data)

        val jsonLog = classifyAttachmentBytes(
            name = "trace.log",
            mimeType = "application/octet-stream",
            bytes = "line 1\nline 2".encodeToByteArray(),
        )
        assertNotNull(jsonLog)
        assertEquals("file", jsonLog.kind)
        assertEquals("text/plain", jsonLog.mimeType)
        assertEquals("line 1\nline 2", jsonLog.text)

        val pdfBinary = classifyAttachmentBytes(
            name = "spec.pdf",
            mimeType = null,
            bytes = byteArrayOf(0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02),
            path = "file:///upload/spec.pdf",
        )
        assertNotNull(pdfBinary)
        assertEquals("file", pdfBinary.kind)
        assertEquals("application/pdf", pdfBinary.mimeType)
        assertEquals("file:///upload/spec.pdf", pdfBinary.path)
        assertNull(pdfBinary.text)
        assertEquals("JVBERgABAg==", pdfBinary.data)

        val atLimit = classifyAttachmentBytes(
            name = "ok.bin",
            mimeType = null,
            bytes = ByteArray(MAX_ATTACHMENT_BYTES) { 1 },
        )
        assertNotNull(atLimit)

        val oversized = classifyAttachmentBytes(
            name = "too-big.bin",
            mimeType = null,
            bytes = ByteArray(MAX_ATTACHMENT_BYTES + 1) { 1 },
        )
        assertNull(oversized)
    }
}
