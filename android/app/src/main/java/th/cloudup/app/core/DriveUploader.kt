package th.cloudup.app.core

import java.io.IOException
import java.io.InputStream
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

/**
 * Google Drive resumable upload over an existing session URL.
 * The session URL is the only credential; no auth header is sent.
 *
 * Rules: chunk PUTs with `Content-Range: bytes <start>-<end>/<total>`, every
 * chunk but the last a multiple of 256 KiB; 308 + `Range` header tells what
 * Drive already has; 200/201 finishes; 404/410 is an expired session;
 * 5xx/429/IOException are retried with backoff after querying the range.
 */
class DriveUploader(
    private val http: OkHttpClient,
    chunkSize: Long = DEFAULT_CHUNK,
) {
    private val chunkSize: Long = normalizeChunkSize(chunkSize)

    fun upload(
        uploadUrl: String,
        source: ByteSource,
        mimeType: String,
        onProgress: (sent: Long, total: Long) -> Unit,
        isCancelled: () -> Boolean = { false },
        sleeper: (Long) -> Unit = { Thread.sleep(it) },
    ): String {
        val url = uploadUrl.toHttpUrl()
        val total = source.size

        if (total == 0L) {
            var failures = 0
            while (true) {
                if (isCancelled()) throw UploadException("cancelled")
                val result = put(url, 0, 0, total, EmptyBody)
                when (result) {
                    is Put.Done -> {
                        onProgress(0, 0)
                        return result.id
                    }
                    is Put.Expired -> throw UploadException("session_expired")
                    is Put.Accepted -> Unit
                    is Put.Retry -> {
                        failures++
                        if (failures >= MAX_ATTEMPTS) throw UploadException("http_${result.code}")
                        sleeper(backoff(failures))
                        when (val query = queryRange(url, total)) {
                            is Query.Done -> { onProgress(0, 0); return query.id }
                            is Query.Expired -> throw UploadException("session_expired")
                            is Query.Resume, is Query.Retry -> Unit
                        }
                    }
                }
            }
        }

        var start = 0L
        var failures = 0
        while (start < total) {
            if (isCancelled()) throw UploadException("cancelled")
            val end = minOf(start + chunkSize, total) - 1
            val chunkStart = start
            val body = SourceBody(source, start, end - start + 1, mimeType) { written ->
                onProgress(chunkStart + written, total)
            }
            val result = put(url, start, end, total, body)
            when (result) {
                is Put.Done -> {
                    onProgress(total, total)
                    return result.id
                }
                is Put.Expired -> throw UploadException("session_expired")
                is Put.Accepted -> {
                    if (result.next > start) {
                        failures = 0
                    } else {
                        // 308 that stored nothing new: count it, or a stuck session would loop forever.
                        failures++
                        if (failures >= MAX_ATTEMPTS) throw UploadException("http_stalled")
                        sleeper(backoff(failures))
                    }
                    start = minOf(maxOf(result.next, start), total)
                    onProgress(start, total)
                }
                is Put.Retry -> {
                    failures++
                    if (failures >= MAX_ATTEMPTS) throw UploadException("http_${result.code}")
                    sleeper(backoff(failures))
                    when (val query = queryRange(url, total)) {
                        is Query.Done -> { onProgress(total, total); return query.id }
                        is Query.Expired -> throw UploadException("session_expired")
                        is Query.Resume -> {
                            if (query.offset > start) failures = 0
                            start = minOf(maxOf(query.offset, start), total)
                            onProgress(start, total)
                        }
                        is Query.Retry -> Unit
                    }
                }
            }
        }
        return ""
    }

    private fun put(url: okhttp3.HttpUrl, start: Long, end: Long, total: Long, body: RequestBody): Put {
        val request = Request.Builder()
            .url(url)
            .header("Content-Range", if (total == 0L) "bytes */0" else "bytes $start-$end/$total")
            .put(body)
            .build()
        val response = try {
            http.newCall(request).execute()
        } catch (e: IOException) {
            return Put.Retry("io")
        }
        response.use { res ->
            val text = try {
                res.body?.string().orEmpty()
            } catch (e: IOException) {
                return Put.Retry("io")
            }
            return when {
                res.code == 308 -> Put.Accepted(parseOffset(res.header("Range"), start))
                res.isSuccessful -> Put.Done(idOf(text))
                res.code == 404 || res.code == 410 -> Put.Expired
                else -> Put.Retry(res.code.toString())
            }
        }
    }

    private fun queryRange(url: okhttp3.HttpUrl, total: Long): Query {
        val request = Request.Builder()
            .url(url)
            .header("Content-Range", "bytes */$total")
            .put(EmptyBody)
            .build()
        val response = try {
            http.newCall(request).execute()
        } catch (e: IOException) {
            return Query.Retry
        }
        response.use { res ->
            val text = try {
                res.body?.string().orEmpty()
            } catch (e: IOException) {
                return Query.Retry
            }
            return when {
                res.code == 308 -> Query.Resume(parseOffset(res.header("Range"), 0))
                res.isSuccessful -> Query.Done(idOf(text))
                res.code == 404 || res.code == 410 -> Query.Expired
                else -> Query.Retry
            }
        }
    }

    private fun idOf(json: String): String =
        (Json.parseObject(json)?.get("id") as? String) ?: ""

    /** `Range: bytes=0-<last>` means everything up to last is stored; absent means nothing. */
    private fun parseOffset(rangeHeader: String?, fallback: Long): Long {
        if (rangeHeader.isNullOrBlank()) return fallback
        val last = rangeHeader.substringAfterLast('-').trim().toLongOrNull() ?: return fallback
        return last + 1
    }

    private fun backoff(attempt: Int): Long {
        var delay = 1000L
        repeat(attempt - 1) { if (delay < 16000L) delay *= 2 }
        return minOf(delay, 16000L)
    }

    private fun normalizeChunkSize(value: Long): Long {
        if (value <= 0L) return DEFAULT_CHUNK
        val floored = value / MIN_CHUNK * MIN_CHUNK
        return if (floored >= MIN_CHUNK) floored else MIN_CHUNK
    }

    private sealed class Put {
        class Done(val id: String) : Put()
        class Accepted(val next: Long) : Put()
        class Retry(val code: String) : Put()
        object Expired : Put()
    }

    private sealed class Query {
        class Done(val id: String) : Query()
        class Resume(val offset: Long) : Query()
        object Expired : Query()
        object Retry : Query()
    }

    /** Streams exactly [length] bytes from [source.open(offset)]. */
    private class SourceBody(
        private val source: ByteSource,
        private val offset: Long,
        private val length: Long,
        private val mime: String,
        private val onWritten: (Long) -> Unit,
    ) : RequestBody() {
        override fun contentType() = mime.toMediaTypeOrNull()
        override fun contentLength() = length
        override fun writeTo(sink: BufferedSink) {
            val buffer = ByteArray(BUFFER)
            source.open(offset).use { input ->
                var remaining = length
                var lastReport = 0L
                while (remaining > 0) {
                    val read = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
                    if (read < 0) throw IOException("source ended ${remaining} bytes early")
                    sink.write(buffer, 0, read)
                    remaining -= read
                    val written = length - remaining
                    // Report about every 1 MiB so progress moves smoothly inside a 16 MiB chunk.
                    if (written - lastReport >= PROGRESS_STEP || remaining == 0L) {
                        sink.flush()
                        lastReport = written
                        onWritten(written)
                    }
                }
            }
        }
    }

    private object EmptyBody : RequestBody() {
        override fun contentType() = null
        override fun contentLength() = 0L
        override fun writeTo(sink: BufferedSink) = Unit
    }

    companion object {
        const val DEFAULT_CHUNK = 16L * 1024 * 1024
        const val MIN_CHUNK = 256L * 1024
        const val MAX_ATTEMPTS = 5
        private const val BUFFER = 64 * 1024
        private const val PROGRESS_STEP = 1024L * 1024
    }
}
