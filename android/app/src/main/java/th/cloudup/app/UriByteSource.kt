package th.cloudup.app

import android.content.ContentResolver
import android.net.Uri
import java.io.FileNotFoundException
import java.io.InputStream
import th.cloudup.app.core.ByteSource

/** Streams a content:// URI in chunks; the resolver opens it anew at every offset. */
class UriByteSource(
    private val resolver: ContentResolver,
    private val uri: Uri,
    override val size: Long,
) : ByteSource {

    override fun open(offset: Long): InputStream {
        val input = resolver.openInputStream(uri) ?: throw FileNotFoundException(uri.toString())
        var skipped = 0L
        while (skipped < offset) {
            val step = input.skip(offset - skipped)
            if (step <= 0) {
                // skip() may return 0 on some providers; fall back to reading.
                if (input.read() < 0) break
                skipped++
            } else {
                skipped += step
            }
        }
        return input
    }
}
