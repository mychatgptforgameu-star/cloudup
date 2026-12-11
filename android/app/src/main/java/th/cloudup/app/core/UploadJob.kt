package th.cloudup.app.core

/**
 * One full upload: start a session, send the bytes, and on an expired session
 * (404/410) start a fresh session exactly once and send again.
 */
class UploadJob(
    private val start: StartClient,
    private val uploader: DriveUploader,
    private val sleeper: (Long) -> Unit = { Thread.sleep(it) },
) {

    fun run(
        fileName: String,
        mimeType: String,
        sender: String,
        source: ByteSource,
        onProgress: (sent: Long, total: Long) -> Unit,
        isCancelled: () -> Boolean = { false },
    ): String {
        val uploadUrl = startWithRetry(fileName, mimeType, source.size, sender)
        return try {
            uploader.upload(uploadUrl, source, mimeType, onProgress, isCancelled)
        } catch (e: UploadException) {
            if (e.code != "session_expired") throw e
            if (isCancelled()) throw UploadException("cancelled")
            val fresh = startWithRetry(fileName, mimeType, source.size, sender)
            uploader.upload(fresh, source, mimeType, onProgress, isCancelled)
        }
    }

    /**
     * Apps Script sometimes answers a one-off HTML page or a 5xx; try the start call up to
     * [START_ATTEMPTS] times (waits 2 s, 4 s). Errors the server meant (bad_size etc.) fail at once.
     */
    private fun startWithRetry(fileName: String, mimeType: String, size: Long, sender: String): String {
        var attempt = 1
        while (true) {
            try {
                return start.start(fileName, mimeType, size, sender)
            } catch (e: Exception) {
                val transient = when (e) {
                    is UploadException -> e.code == "start:bad_response" || e.code == "start:server" ||
                        e.code == "start:http_429" || e.code.startsWith("start:http_5")
                    is java.io.IOException -> true
                    else -> false
                }
                if (!transient || attempt >= START_ATTEMPTS) throw e
                sleeper(2000L shl (attempt - 1))
                attempt++
            }
        }
    }

    companion object {
        const val START_ATTEMPTS = 3
    }
}
