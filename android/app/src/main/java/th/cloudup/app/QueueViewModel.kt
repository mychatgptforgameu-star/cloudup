package th.cloudup.app

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

class QueueViewModel(application: Application) : AndroidViewModel(application) {

    private val app: CloudUpApp get() = getApplication()

    fun add(uris: List<Uri>) {
        if (uris.isEmpty()) return
        viewModelScope.launch { Enqueuer.addUris(app, uris, app.sender()) }
    }

    fun retry(id: String) {
        viewModelScope.launch {
            app.store.requeue(id)
            Enqueuer.enqueueWork(app)
        }
    }

    fun clearFinished() {
        viewModelScope.launch { app.store.clearFinished() }
    }

    fun saveSender(value: String) = app.saveSender(value.take(40))
}
