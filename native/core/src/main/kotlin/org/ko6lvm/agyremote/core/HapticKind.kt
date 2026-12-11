package org.ko6lvm.agyremote.core

import java.util.Locale

enum class HapticKind(val wireKey: String) {
    TAP("tap"),
    TICK("tick"),
    STREAM_TICK("stream_tick"),
    TOGGLE_ON("toggle_on"),
    TOGGLE_OFF("toggle_off"),
    THRESHOLD_ACTIVATE("threshold_activate"),
    THRESHOLD_DEACTIVATE("threshold_deactivate"),
    GESTURE_END("gesture_end"),
    CONFIRM("confirm"),
    REJECT("reject"),
    ATTENTION("attention"),
    MILESTONE("milestone"),
    ;

    companion object {
        private val byKey: Map<String, HapticKind> = entries.associateBy { it.wireKey }

        fun fromKey(raw: String?): HapticKind? {
            if (raw == null) return null
            val key = raw.trim().lowercase(Locale.US)
            if (key.isEmpty()) return null
            return byKey[key]
        }
    }
}
