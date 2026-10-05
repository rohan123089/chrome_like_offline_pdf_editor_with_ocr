package com.rohanw.pdfeditor.core

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.UUID

data class InkPoint(val x: Double, val y: Double, val p: Double? = null)

/**
 * One editor record, stored as the same JSON object the web editor uses (project schema v5).
 * Fields this app doesn't know about are kept untouched so files round-trip with the desktop.
 */
@Immutable
class Annotation(val json: JsonObject) {
    val id: String get() = str("id").orEmpty()
    val type: String get() = str("type").orEmpty()
    val page: Int get() = json["page"]?.jsonPrimitive?.intOrNull ?: 0
    val x: Double get() = num("x") ?: 0.0
    val y: Double get() = num("y") ?: 0.0
    val w: Double get() = num("w") ?: 0.0
    val h: Double get() = num("h") ?: 0.0
    val color: String? get() = str("color")
    val stroke: Double? get() = num("stroke")
    val opacity: Double? get() = num("opacity")
    val text: String? get() = str("text")
    val fontSize: Double? get() = num("fontSize")
    val highlighter: Boolean get() = bool("highlighter") == true
    val shape: String? get() = str("shape")

    val points: List<InkPoint> by lazy {
        (json["points"] as? JsonArray)?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val px = o["x"]?.jsonPrimitive?.doubleOrNull ?: return@mapNotNull null
            val py = o["y"]?.jsonPrimitive?.doubleOrNull ?: return@mapNotNull null
            InkPoint(px, py, o["p"]?.jsonPrimitive?.doubleOrNull)
        } ?: emptyList()
    }

    fun str(key: String): String? = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    fun num(key: String): Double? = (json[key] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() }
    fun bool(key: String): Boolean? = (json[key] as? JsonPrimitive)?.booleanOrNull

    /** Copy with fields replaced; a null value removes the key. */
    fun with(vararg changes: Pair<String, Any?>): Annotation = Annotation(
        buildJsonObject {
            val changed = changes.toMap()
            json.forEach { (k, v) -> if (k !in changed) put(k, v) }
            changed.forEach { (k, v) -> toJson(v)?.let { put(k, it) } }
        },
    )

    fun withPoints(points: List<InkPoint>): Annotation = with("points" to pointsJson(points))

    override fun equals(other: Any?) = other is Annotation && other.json == json
    override fun hashCode() = json.hashCode()
    override fun toString() = json.toString()

    companion object {
        val JSON = Json { ignoreUnknownKeys = true }

        fun newId(): String = UUID.randomUUID().toString()

        fun create(vararg fields: Pair<String, Any?>): Annotation =
            Annotation(buildJsonObject { fields.forEach { (k, v) -> toJson(v)?.let { put(k, it) } } })

        fun parse(text: String): Annotation? =
            runCatching { Annotation(JSON.parseToJsonElement(text).jsonObject) }.getOrNull()

        fun listToJson(list: List<Annotation>): String = JsonArray(list.map { it.json }).toString()

        fun listFromJson(text: String): List<Annotation> =
            runCatching { JSON.parseToJsonElement(text).jsonArray.mapNotNull { (it as? JsonObject)?.let(::Annotation) } }
                .getOrDefault(emptyList())

        fun pointsJson(points: List<InkPoint>): JsonArray = buildJsonArray {
            points.forEach { pt ->
                add(
                    buildJsonObject {
                        put("x", JsonPrimitive(round3(pt.x)))
                        put("y", JsonPrimitive(round3(pt.y)))
                        pt.p?.let { put("p", JsonPrimitive(round3(it))) }
                    },
                )
            }
        }

        fun round3(v: Double): Double = Math.round(v * 1000) / 1000.0

        @Suppress("UNCHECKED_CAST")
        fun toJson(v: Any?): JsonElement? = when (v) {
            null -> null
            is JsonElement -> v
            is String -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            is Int -> JsonPrimitive(v)
            is Long -> JsonPrimitive(v)
            is Float -> JsonPrimitive(round3(v.toDouble()))
            is Double -> JsonPrimitive(round3(v))
            is List<*> -> JsonArray(v.mapNotNull { toJson(it) ?: JsonNull })
            is Map<*, *> -> JsonObject((v as Map<String, Any?>).mapValues { toJson(it.value) ?: JsonNull })
            else -> JsonPrimitive(v.toString())
        }
    }
}
