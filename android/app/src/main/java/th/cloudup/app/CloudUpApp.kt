package th.cloudup.app

import android.app.Application
import android.content.SharedPreferences
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class CloudUpApp : Application() {

    lateinit var store: UploadStore
    lateinit var prefs: SharedPreferences
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences("cloudup", MODE_PRIVATE)
        store = UploadStore(File(filesDir, "queue.json"))
        Notifications.ensureChannel(this)
        appScope.launch { store.load() }
    }

    fun sender(): String = prefs.getString("sender", "").orEmpty()

    fun saveSender(value: String) {
        prefs.edit().putString("sender", value).apply()
    }
}

val android.content.Context.app: CloudUpApp
    get() = applicationContext as CloudUpApp
