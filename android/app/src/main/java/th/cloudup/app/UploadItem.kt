package th.cloudup.app

import org.json.JSONObject

enum class ItemState { QUEUED, RUNNING, DONE, FAILED }

/** One queued upload. Persisted as JSON in the app's files dir. */
data class UploadItem(
    val id: String,
    val uri: String,
    val name: String,
    val mime: String,
    val size: Long,
    val sender: String,
    val state: ItemState = ItemState.QUEUED,
    val sent: Long = 0L,
    val error: String = "",
) {
    val percent: Int
        get() = if (size <= 0L) 0 else ((sent * 100) / size).toInt().coerceIn(0, 100)

    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("uri", uri)
        .put("name", name)
        .put("mime", mime)
        .put("size", size)
        .put("sender", sender)
        .put("state", state.name)
        .put("sent", sent)
        .put("error", error)

    companion object {
        fun fromJson(json: JSONObject): UploadItem = UploadItem(
            id = json.getString("id"),
            uri = json.getString("uri"),
            name = json.optString("name", "file"),
            mime = json.optString("mime", "application/octet-stream"),
            size = json.optLong("size", 0L),
            sender = json.optString("sender", ""),
            state = runCatching { ItemState.valueOf(json.optString("state", "QUEUED")) }
                .getOrDefault(ItemState.QUEUED),
            sent = json.optLong("sent", 0L),
            error = json.optString("error", ""),
        )
    }
}
