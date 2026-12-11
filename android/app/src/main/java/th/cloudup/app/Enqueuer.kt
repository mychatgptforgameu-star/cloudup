package th.cloudup.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Turns picked or shared URIs into queue items and starts the upload work. */
object Enqueuer {

    const val WORK_NAME = "cloudup-queue"

    suspend fun addUris(context: Context, uris: List<Uri>, sender: String): Int {
        val app = context.app
        val built = withContext(Dispatchers.IO) {
            uris.mapIndexedNotNull { index, uri -> build(app, uri, index, sender) }
        }
        if (built.isNotEmpty()) {
            app.store.add(built)
            if (built.any { it.state == ItemState.QUEUED }) enqueueWork(context)
        }
        return built.size
    }

    suspend fun enqueueWork(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = OneTimeWorkRequestBuilder<UploadWorker>()
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    private fun build(app: CloudUpApp, uri: Uri, index: Int, sender: String): UploadItem? {
        try {
            app.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            // Picker URIs (and some share URIs) cannot be persisted; ignore.
        }

        var name = "file-$index"
        var size = -1L
        val mime = app.contentResolver.getType(uri) ?: "application/octet-stream"
        try {
            app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (nameIndex >= 0 && !cursor.isNull(nameIndex)) {
                            cursor.getString(nameIndex)?.let { if (it.isNotBlank()) name = it }
                        }
                        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex)
                    }
                }
        } catch (_: SecurityException) {
            // keep the fallbacks
        } catch (_: Exception) {
            // keep the fallbacks
        }

        if (size < 0L) size = countBytes(app, uri)
        val readable = size >= 0L

        // An unreadable URI must not turn into an empty upload: show it as failed instead.
        return UploadItem(
            id = UUID.randomUUID().toString(),
            uri = uri.toString(),
            name = name,
            mime = mime,
            size = size.coerceAtLeast(0L),
            sender = sender,
            state = if (readable) ItemState.QUEUED else ItemState.FAILED,
            error = if (readable) "" else Errors.message("no_access"),
        )
    }

    /** Size by reading the stream once; -1 when it can't be opened. */
    private fun countBytes(app: CloudUpApp, uri: Uri): Long = try {
        app.contentResolver.openInputStream(uri)?.use { input ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
            }
            total
        } ?: -1L
    } catch (_: Exception) {
        -1L
    }
}
