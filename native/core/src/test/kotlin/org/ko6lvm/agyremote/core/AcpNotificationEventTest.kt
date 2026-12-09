package org.ko6lvm.agyremote.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class AcpNotificationEventTest {
    @Test
    fun parsesNestedPermissionRequestAndResolution() {
        val permJson = """
            {
              "type": "permission_request",
              "sessionId": "node:mac:chat-1",
              "request": {
                "requestId": "node:mac:req-42",
                "title": "Run shell command",
                "command": "npm test",
                "options": [
                  {"optionId": "allow_once", "name": "Allow once", "kind": "allow_once"},
                  {"optionId": "reject", "name": "Deny", "kind": "reject_once"}
                ]
              }
            }
        """.trimIndent()
        val ev = AcpNotificationParser.parse(permJson)
        val perm = assertIs<AcpNotificationEvent.PermissionRequired>(ev)
        assertEquals("node:mac:req-42", perm.requestId)
        assertEquals("node:mac:chat-1", perm.sessionId)
        assertEquals("Run shell command", perm.title)
        assertEquals("npm test", perm.command)
        assertEquals(2, perm.options.size)
        assertEquals("allow_once", perm.options[0].optionId)

        val resolved = AcpNotificationParser.parse("""{"type":"permission_resolved","requestId":"node:mac:req-42"}""")
        val resEv = assertIs<AcpNotificationEvent.PermissionResolved>(resolved)
        assertEquals("node:mac:req-42", resEv.requestId)
    }

    @Test
    fun parsesQuestionTurnDoneAndTurnError() {
        val qEv = AcpNotificationParser.parse(
            """{"type":"question_request","sessionId":"s1","request":{"requestId":"q1","questions":[{"question":"Which port?"}]}}""",
        )
        val q = assertIs<AcpNotificationEvent.QuestionRequired>(qEv)
        assertEquals("q1", q.requestId)
        assertEquals("Which port?", q.prompt)

        val done = assertIs<AcpNotificationEvent.TurnCompleted>(
            AcpNotificationParser.parse("""{"type":"turn_done","sessionId":"s1","title":"Refactor"}"""),
        )
        assertEquals("Refactor", done.title)

        val err = assertIs<AcpNotificationEvent.TurnFailed>(
            AcpNotificationParser.parse("""{"type":"turn_error","sessionId":"s1","title":"Build","error":"Exit 1"}"""),
        )
        assertEquals("Exit 1", err.error)

        assertNull(AcpNotificationParser.parse("""{"type":"session_update","sessionId":"s1"}"""))
        assertNull(AcpNotificationParser.parse("not json"))
    }
}
