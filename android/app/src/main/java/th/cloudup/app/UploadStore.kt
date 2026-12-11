package th.cloudup.app

import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray

/** Queue of uploads, persisted as JSON and guarded by a Mutex for parallel workers. */
class UploadStore(private val file: File) {

    private val mutex = Mutex()
    private val state = MutableStateFlow<List<UploadItem>>(emptyList())
    val items: StateFlow<List<UploadItem>> = state.asStateFlow()

    private var loaded = false

    suspend fun load() = mutex.withLock { ensureLoaded() }

    /** Loads the file once; every public call runs this first, so a worker started before the app's load still sees the queue. */
    private fun ensureLoaded() {
        if (loaded) return
        loaded = true
        val items = runCatching { read() }.getOrDefault(emptyList())
        state.value = items.map { if (it.state == ItemState.RUNNING) it.copy(state = ItemState.QUEUED) else it }
        persist()
    }

    suspend fun add(newItems: List<UploadItem>) = mutex.withLock {
        ensureLoaded()
        state.value = state.value + newItems
        persist()
    }

    /** Marks and returns up to [limit] queued items as running. */
    suspend fun claim(limit: Int): List<UploadItem> = mutex.withLock {
        ensureLoaded()
        val picked = mutableListOf<UploadItem>()
        state.value = state.value.map {
            if (it.state == ItemState.QUEUED && picked.size < limit) {
                it.copy(state = ItemState.RUNNING, sent = 0L, error = "").also { hit -> picked += hit }
            } else {
                it
            }
        }
        if (picked.isNotEmpty()) persist()
        picked
    }

    suspend fun setSent(id: String, sent: Long) = mutex.withLock {
        ensureLoaded()
        state.value = state.value.map { if (it.id == id) it.copy(sent = sent) else it }
    }

    suspend fun finish(id: String, error: String = "") = mutex.withLock {
        ensureLoaded()
        state.value = state.value.map {
            if (it.id != id) it
            else if (error.isEmpty()) it.copy(state = ItemState.DONE, sent = it.size)
            else it.copy(state = ItemState.FAILED, error = error)
        }
        persist()
    }

    suspend fun requeue(id: String) = mutex.withLock {
        ensureLoaded()
        state.value = state.value.map {
            if (it.id == id) it.copy(state = ItemState.QUEUED, sent = 0L, error = "") else it
        }
        persist()
    }

    suspend fun clearFinished() = mutex.withLock {
        ensureLoaded()
        state.value = state.value.filter { it.state == ItemState.QUEUED || it.state == ItemState.RUNNING }
        persist()
    }

    suspend fun snapshot(): List<UploadItem> = mutex.withLock { ensureLoaded(); state.value }

    private fun read(): List<UploadItem> {
        if (!file.exists()) return emptyList()
        val array = JSONArray(file.readText(Charsets.UTF_8))
        return (0 until array.length()).mapNotNull {
            runCatching { UploadItem.fromJson(array.getJSONObject(it)) }.getOrNull()
        }
    }

    private fun persist() {
        val array = JSONArray()
        state.value.forEach { array.put(it.toJson()) }
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(array.toString(), Charsets.UTF_8)
        if (!tmp.renameTo(file)) {
            file.writeText(array.toString(), Charsets.UTF_8)
            tmp.delete()
        }
    }
}
