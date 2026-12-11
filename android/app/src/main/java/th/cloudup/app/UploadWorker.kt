package th.cloudup.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import java.io.FileNotFoundException
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import th.cloudup.app.core.DriveUploader
import th.cloudup.app.core.StartClient
import th.cloudup.app.core.UploadException
import th.cloudup.app.core.UploadJob

/** Sends the queued files, up to three at a time, in the foreground. */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val store = applicationContext.app.store
        var lastPush = 0L

        suspend fun pushProgress(force: Boolean = false) {
            val now = System.currentTimeMillis()
            if (!force && now - lastPush < 500L) return
            lastPush = now
            val snapshot = store.snapshot()
            runCatching {
                setForeground(
                    Notifications.progress(
                        applicationContext,
                        snapshot.count { it.state == ItemState.DONE },
                        snapshot.size,
                        snapshot.sumOf { it.sent },
                        snapshot.sumOf { it.size },
                    ),
                )
            }
        }

        pushProgress(force = true)

        val progressScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        var waitForNetwork = false
        while (!isStopped && !waitForNetwork) {
            val batch = store.claim(PARALLEL)
            if (batch.isEmpty()) break
            val outcomes = coroutineScope {
                batch.map { item -> async(Dispatchers.IO) { process(item, progressScope) { pushProgress() } } }.awaitAll()
            }
            if (outcomes.any { it == Outcome.REQUEUED }) waitForNetwork = true
        }

        if (isStopped || waitForNetwork) {
            // Unfinished items went back to the queue; WorkManager reruns us once the network is back.
            return Result.retry()
        }
        val finalSnapshot = store.snapshot()
        Notifications.summary(
            applicationContext,
            finalSnapshot.count { it.state == ItemState.DONE },
            finalSnapshot.count { it.state == ItemState.FAILED },
        )
        return Result.success()
    }

    private enum class Outcome { DONE, FAILED, REQUEUED }

    private suspend fun process(item: UploadItem, scope: CoroutineScope, onTick: suspend () -> Unit): Outcome {
        val app = applicationContext.app
        if (!online()) {
            app.store.requeue(item.id)
            return Outcome.REQUEUED
        }
        val source = UriByteSource(app.contentResolver, Uri.parse(item.uri), item.size)
        val job = UploadJob(StartClient(BuildConfig.UPLOAD_ENDPOINT, Http.start), DriveUploader(Http.drive))
        return try {
            job.run(
                fileName = item.name,
                mimeType = item.mime,
                sender = item.sender,
                source = source,
                onProgress = { sent, _ ->
                    scope.launch {
                        app.store.setSent(item.id, sent)
                        onTick()
                    }
                },
                isCancelled = { isStopped },
            )
            app.store.finish(item.id)
            Outcome.DONE
        } catch (e: CancellationException) {
            app.store.requeue(item.id)
            throw e
        } catch (e: UploadException) {
            failOrRequeue(item, e.code, network = e.code == "cancelled" || e.code == "http_io")
        } catch (e: SecurityException) {
            failOrRequeue(item, "no_access", network = false)
        } catch (e: FileNotFoundException) {
            failOrRequeue(item, "no_access", network = false)
        } catch (e: IOException) {
            failOrRequeue(item, "io", network = true)
        }
    }

    /** Network trouble (or a stop) while offline puts the item back in the queue; anything else is a failure. */
    private suspend fun failOrRequeue(item: UploadItem, code: String, network: Boolean): Outcome {
        val store = applicationContext.app.store
        if (isStopped || (network && !online())) {
            store.requeue(item.id)
            return Outcome.REQUEUED
        }
        store.finish(item.id, Errors.message(code))
        return Outcome.FAILED
    }

    private fun online(): Boolean {
        val manager = applicationContext.getSystemService(ConnectivityManager::class.java) ?: return true
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    companion object {
        const val PARALLEL = 3
    }
}
