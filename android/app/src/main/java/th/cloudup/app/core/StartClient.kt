package th.cloudup.app.core

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Asks the Apps Script server for a Drive resumable upload session.
 * Uses an OkHttpClient that follows redirects (the 302 answer becomes a GET).
 */
class StartClient(private val endpoint: String, private val http: OkHttpClient) {

    fun start(fileName: String, mimeType: String, size: Long, sender: String): String {
        val body = buildString {
            append('{')
            append("\"action\":\"start\",")
            append("\"fileName\":").append(Json.quote(fileName)).append(',')
            append("\"mimeType\":").append(Json.quote(mimeType)).append(',')
            append("\"size\":").append(size).append(',')
            append("\"sender\":").append(Json.quote(sender))
            append('}')
        }
        val request = Request.Builder()
            .url(endpoint.toHttpUrl())
            .header("Content-Type", "text/plain;charset=utf-8")
            .post(body.toRequestBody("text/plain; charset=utf-8".toMediaType()))
            .build()

        val response = http.newCall(request).execute()
        response.use { res ->
            if (!res.isSuccessful) throw UploadException("start:http_${res.code}")
            val text = try {
                res.body?.string() ?: ""
            } catch (e: Exception) {
                throw UploadException("start:bad_response")
            }
            val data = Json.parseObject(text) ?: throw UploadException("start:bad_response")
            if (data["ok"] == false) {
                val error = data["error"] as? String ?: "unknown"
                throw UploadException("start:$error")
            }
            if (data["ok"] != true) throw UploadException("start:bad_response")
            val uploadUrl = data["uploadUrl"] as? String
            if (uploadUrl.isNullOrEmpty()) throw UploadException("start:bad_response")
            return uploadUrl
        }
    }
}
